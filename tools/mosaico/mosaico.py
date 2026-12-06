"""© 2026 Kauê Moreira · (65) 99251-2476 — todos os direitos reservados.

Gera o mosaico de satélite próprio do app a partir do Sentinel-2 (Copernicus).

Busca cenas Sentinel-2 L2A no catálogo público da AWS (Earth Search, sem conta),
remove nuvens e sombras pixel a pixel (camada SCL), calcula a mediana de cada pixel
e grava imagens de mapa no padrão {z}/{x}/{y}.jpg (Web Mercator), prontas para o Leaflet.

O Sentinel-2 tem 10 m por pixel, o que corresponde ao zoom 14. Os zooms menores são
gerados reduzindo a imagem; nos zooms maiores o próprio app amplia (maxNativeZoom).

Licença dos dados: livre, inclusive comercial, com o crédito
"Contains modified Copernicus Sentinel data <ano>".

Uso (na pasta tools/mosaico):
  .venv/Scripts/python mosaico.py --raio-km 10 --saida saida/amostra       # amostra rápida (círculo)
  .venv/Scripts/python mosaico.py --limites limites/*.geojson --saida saida/completo
      # municípios atendidos (limites do IBGE em limites/), com --folga-km de margem na divisa
"""
import argparse
import json
import math
import os
import time
from pathlib import Path

import numpy as np
from affine import Affine
from odc.geo.geobox import GeoBox
from odc.stac import configure_rio, load
from PIL import Image
from pystac_client import Client
from shapely.geometry import box, mapping, shape
from shapely.ops import unary_union
from shapely.prepared import prep

STAC = "https://earth-search.aws.element84.com/v1"
COLECAO = "sentinel-2-c1-l2a"
R = 20037508.342789244          # meia-largura do mundo em Web Mercator (m)
TILE = 256
Z_NATIVO = 14                   # 9,55 m/pixel no Equador: o mais próximo dos 10 m do Sentinel-2
RES = 2 * R / (TILE * 2 ** Z_NATIVO)
BLOCO = 8                       # processa 8x8 tiles do z14 por vez (2048x2048 px) para caber na memória
# Classes SCL aceitas: 4 vegetação, 5 solo exposto, 6 água, 7 não classificado (costuma ser solo claro).
# Ficam de fora: nuvem (8, 9), cirrus (10), sombra de nuvem (3), defeitos (0, 1), áreas escuras (2).
SCL_OK = np.array([4, 5, 6, 7])
THREADS = 8                     # leituras em paralelo da AWS (o gargalo é a banda da internet)


def lonlat_para_tile(lon, lat, z):
    n = 2 ** z
    x = int((lon + 180) / 360 * n)
    y = int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
    return x, y


def tile_para_lonlat(x, y, z):
    n = 2 ** z
    lon = x / n * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))
    return lon, lat


def escolher_cenas(cat, bbox, inicio, fim, n_datas, area=None):
    """Datas limpas, de preferência as mesmas em todas as quadrículas MGRS (blocos de ~110 km do
    Sentinel-2): mesmas datas = mosaico uniforme, sem emendas, e menos download.
    Uma área mais larga que a faixa de uma passagem do satélite (~290 km) não tem data que cubra
    tudo; por isso as datas entram em ordem até cada quadrícula ter n_datas cenas, e de cada data
    só entram as quadrículas que ainda precisam."""
    itens = list(cat.search(collections=[COLECAO], bbox=bbox, datetime=f"{inicio}/{fim}",
                            query={"eo:cloud_cover": {"lt": 10}}).items())
    if area is not None:  # quadrículas que não tocam os municípios não interessam
        itens = [it for it in itens if area.intersects(shape(it.geometry))]
    cod = lambda it: it.properties.get("grid:code", it.id)
    falta = {c: n_datas for c in {cod(it) for it in itens}}
    por_data = {}
    for it in itens:
        por_data.setdefault(it.datetime.date(), []).append(it)
    # prioridade: cobre mais quadrículas, depois menos nuvem na pior delas
    ordem = sorted(por_data.items(), key=lambda kv: (-len({cod(i) for i in kv[1]}),
                                                      max(i.properties["eo:cloud_cover"] for i in kv[1])))
    escolhidos = []
    for data, lst in ordem:
        uteis = [i for i in lst if falta.get(cod(i), 0) > 0]
        if not uteis:
            continue
        for i in uteis:
            falta[cod(i)] -= 1
        print(f"  {data}: {len(uteis)} quadrícula(s), nuvem máx. {max(i.properties['eo:cloud_cover'] for i in uteis):.2f}%")
        escolhidos += uteis
        if not any(falta.values()):
            break
    poucas = sorted(c for c, n in falta.items() if n > 0)
    if poucas:
        print(f"  aviso: quadrículas com menos de {n_datas} datas limpas no período: {', '.join(poucas)}")
    return escolhidos


def colorir(refl, brilho, gama):
    """Refletância (0..~0,4) -> 8 bits com aparência natural. 0 fica reservado para 'sem dado'."""
    v = np.clip(refl / brilho, 0, 1) ** (1 / gama)
    out = (v * 254 + 1).astype(np.uint8)
    out[~np.isfinite(refl).all(axis=-1)] = 0
    return out


def processar_bloco(itens, gbox, brilho, gama):
    bx0, by0, bx1, by1 = gbox.geographic_extent.boundingbox
    doBloco = [it for it in itens if not (it.bbox[2] < bx0 or it.bbox[0] > bx1 or it.bbox[3] < by0 or it.bbox[1] > by1)]
    if not doBloco:
        return None
    ds = load(doBloco, bands=["red", "green", "blue", "scl"], geobox=gbox, groupby="solar_day",
              resampling={"scl": "nearest", "*": "bilinear"}, pool=THREADS, fail_on_error=True)  # falha de leitura vira erro, não buraco preto
    scl = ds["scl"].values
    rgb = np.stack([ds[b].values for b in ("red", "green", "blue")], axis=-1).astype(np.float32)  # t, y, x, 3
    valido = (rgb > 0).all(axis=-1)
    refl = rgb * 0.0001 - 0.1                                  # escala e deslocamento da coleção C1
    limpo = valido & np.isin(scl, SCL_OK)
    # pixel sem nenhuma observação limpa: usa qualquer observação válida (melhor que buraco)
    sem_limpo = ~limpo.any(axis=0)
    usar = np.where(sem_limpo[None], valido, limpo)
    refl[~usar] = np.nan
    with np.errstate(all="ignore"):
        med = np.nanmedian(refl, axis=0)
    return colorir(med, brilho, gama)


def salvar_tile(arr, pasta, z, x, y, qualidade):
    if not arr.any():
        return False
    p = pasta / str(z) / str(x)
    p.mkdir(parents=True, exist_ok=True)
    Image.fromarray(arr).save(p / f"{y}.jpg", quality=qualidade, optimize=True)
    return True


def reduzir_nivel(src, pe, pc, pd, pb):
    """Reduz um nível inteiro (pode ser um memmap de vários GB) faixa por faixa, sem carregá-lo
    na memória. pe/pc/pd/pb: tiles vazios acrescentados à esquerda/cima/direita/baixo para a
    grade ficar com número par de tiles (o tile pai cobre 2x2 filhos)."""
    H, W = src.shape[:2]
    Hp, Wp = H + (pc + pb) * TILE, W + (pe + pd) * TILE
    out = np.zeros((Hp // 2, Wp // 2, 3), np.uint8)
    faixa = 2 * TILE
    for r0 in range(0, Hp, faixa):              # r0: linha no nível já com as bordas
        buf = np.zeros((faixa, Wp, 3), np.uint8)
        s0, s1 = max(0, r0 - pc * TILE), min(H, r0 + faixa - pc * TILE)
        if s1 > s0:
            d0 = s0 + pc * TILE - r0
            buf[d0:d0 + (s1 - s0), pe * TILE:pe * TILE + W] = src[s0:s1]
        out[r0 // 2:(r0 + faixa) // 2] = reduzir(buf)
    return out


def reduzir(arr):
    """Reduz 2x pela média, ignorando pixels sem dado (0)."""
    h, w = arr.shape[0] // 2 * 2, arr.shape[1] // 2 * 2
    a = arr[:h, :w].astype(np.uint16).reshape(h // 2, 2, w // 2, 2, 3)
    valido = (arr[:h, :w] > 0).any(axis=-1).reshape(h // 2, 2, w // 2, 2)
    n = valido.sum(axis=(1, 3))
    soma = (a * valido[..., None]).sum(axis=(1, 3))
    out = np.zeros((h // 2, w // 2, 3), np.uint8)
    ok = n > 0
    out[ok] = np.clip(soma[ok] / n[ok][:, None], 1, 255).astype(np.uint8)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--centro", nargs=2, type=float, default=[-56.08, -13.83], metavar=("LON", "LAT"))
    ap.add_argument("--raio-km", type=float, default=80)
    ap.add_argument("--limites", nargs="+", metavar="GEOJSON",
                    help="em vez de centro/raio: polígonos da área (ex.: limites de municípios do IBGE)")
    ap.add_argument("--folga-km", type=float, default=2, help="margem além dos --limites")
    ap.add_argument("--inicio", default="2026-07-01")
    ap.add_argument("--fim", default="2026-08-31")
    ap.add_argument("--datas", type=int, default=3, help="quantas datas (passagens do satélite) entram na mediana")
    ap.add_argument("--zmin", type=int, default=8)
    ap.add_argument("--brilho", type=float, default=0.25, help="refletância que vira branco")
    ap.add_argument("--gama", type=float, default=1.6)
    ap.add_argument("--qualidade", type=int, default=82)
    ap.add_argument("--saida", default="saida/amostra")
    a = ap.parse_args()

    configure_rio(cloud_defaults=True, aws={"aws_unsigned": True},
                  GDAL_HTTP_MAX_RETRY=5, GDAL_HTTP_RETRY_DELAY=3, GDAL_HTTP_TIMEOUT=60)  # rede instável: o GDAL refaz o pedido
    if a.limites:
        geoms = []
        for f in a.limites:
            gj = json.loads(Path(f).read_text(encoding="utf-8"))
            feats = gj["features"] if gj.get("type") == "FeatureCollection" else [gj]
            geoms += [shape(ft.get("geometry", ft)) for ft in feats]
        area = unary_union(geoms).buffer(a.folga_km / 111.32)
        bbox = list(area.bounds)
    else:
        lon, lat = a.centro
        dlat = a.raio_km / 111.32
        dlon = a.raio_km / (111.32 * math.cos(math.radians(lat)))
        bbox = [lon - dlon, lat - dlat, lon + dlon, lat + dlat]
        area = box(*bbox)
    area_p = prep(area)
    tx0, ty0 = lonlat_para_tile(bbox[0], bbox[3], Z_NATIVO)
    tx1, ty1 = lonlat_para_tile(bbox[2], bbox[1], Z_NATIVO)
    nx, ny = tx1 - tx0 + 1, ty1 - ty0 + 1
    saida = Path(a.saida)
    pasta = saida / "sat"
    pasta.mkdir(parents=True, exist_ok=True)
    # tiles do z14 que tocam a área: só esses são processados e gravados
    def caixa_tile(x, y):
        o, n = tile_para_lonlat(x, y, Z_NATIVO)
        l, s = tile_para_lonlat(x + 1, y + 1, Z_NATIVO)
        return box(o, s, l, n)
    dentro = np.array([[area_p.intersects(caixa_tile(tx0 + i, ty0 + j)) for i in range(nx)] for j in range(ny)])
    print(f"Área: {[round(v, 4) for v in bbox]}  ->  grade {nx}x{ny} no z{Z_NATIVO}, {int(dentro.sum())} tiles dentro da área")

    cat = Client.open(STAC)
    itens = escolher_cenas(cat, bbox, a.inicio, a.fim, a.datas, area)
    print(f"{len(itens)} cenas escolhidas")

    # imagem inteira do z14 em disco (memmap), para depois gerar os zooms menores.
    # Se o processamento for interrompido, rodar de novo com os mesmos parâmetros retoma de onde parou.
    arq = saida / "z14.npy"
    forma = (ny * TILE, nx * TILE, 3)
    retomar = arq.exists() and np.load(arq, mmap_mode="r").shape == forma
    mosaico = np.lib.format.open_memmap(arq, mode="r+" if retomar else "w+", dtype=np.uint8, shape=None if retomar else forma)
    if retomar:
        print("Retomando processamento anterior (blocos já prontos são pulados)")
    inicio = time.time()
    blocos = [(bx, by) for by in range(0, ny, BLOCO) for bx in range(0, nx, BLOCO)
              if dentro[by:by + BLOCO, bx:bx + BLOCO].any()]  # blocos fora da área nem são baixados
    feitos = 0
    for i, (bx, by) in enumerate(blocos, 1):
        w, h = min(BLOCO, nx - bx), min(BLOCO, ny - by)
        janela = (slice(by * TILE, (by + h) * TILE), slice(bx * TILE, (bx + w) * TILE))
        if retomar and mosaico[janela].any():
            continue
        x0 = -R + (tx0 + bx) * TILE * RES
        y1 = R - (ty0 + by) * TILE * RES
        gbox = GeoBox((h * TILE, w * TILE), Affine(RES, 0, x0, 0, -RES, y1), "EPSG:3857")
        for tentativa in range(1, 7):  # a rede pode falhar no meio de horas de download
            try:
                img = processar_bloco(itens, gbox, a.brilho, a.gama)
                break
            except Exception as e:
                if tentativa == 6:
                    raise SystemExit(f"Bloco {i} falhou 6 vezes ({e}). Rode o mesmo comando de novo para retomar.")
                espera = 30 * 2 ** (tentativa - 1)  # 30 s, 1 min, 2 min, 4 min, 8 min
                print(f"  bloco {i}: erro ({e}), tentando de novo em {espera} s", flush=True)
                time.sleep(espera)
        if img is not None:
            # tiles do bloco que ficam fora da área viram "sem dado" (não são gravados)
            fora = ~dentro[by:by + h, bx:bx + w]
            img[np.repeat(np.repeat(fora, TILE, 0), TILE, 1)] = 0
            mosaico[janela] = img
            mosaico.flush()
        feitos += 1
        dec = time.time() - inicio
        restantes = len(blocos) - i
        print(f"  bloco {i}/{len(blocos)}  ({dec / 60:.1f} min, faltam ~{dec / feitos * restantes / 60:.0f} min)", flush=True)

    # grava os tiles do z14 e reduz nível a nível até zmin
    total = 0
    nivel, ox, oy = mosaico, tx0, ty0  # o z14 continua em disco (memmap); os níveis menores cabem na memória
    for z in range(Z_NATIVO, a.zmin - 1, -1):
        th, tw = nivel.shape[0] // TILE, nivel.shape[1] // TILE
        n = sum(salvar_tile(nivel[j * TILE:(j + 1) * TILE, i * TILE:(i + 1) * TILE], pasta, z, ox + i, oy + j, a.qualidade)
                for j in range(th) for i in range(tw))
        total += n
        print(f"  z{z}: {n} tiles")
        if z == a.zmin:
            break
        # alinha a grade em número par de tiles antes de reduzir (o tile pai cobre 2x2 filhos)
        pe, pc = ox % 2, oy % 2
        pd, pb = (ox + tw) % 2, (oy + th) % 2
        nivel = reduzir_nivel(nivel, pe, pc, pd, pb)
        ox, oy = (ox - pe) // 2, (oy - pc) // 2

    oeste, norte = tile_para_lonlat(tx0, ty0, Z_NATIVO)
    leste, sul = tile_para_lonlat(tx1 + 1, ty1 + 1, Z_NATIVO)
    anos = sorted({it.datetime.year for it in itens})
    info = {
        "limites": [[sul, oeste], [norte, leste]], "zmin": a.zmin, "zmax_nativo": Z_NATIVO,
        "periodo": [a.inicio, a.fim], "cenas": sorted(it.id for it in itens),
        "atribuicao": f"Contains modified Copernicus Sentinel data {'-'.join(map(str, anos))}",
        "gerado_em": time.strftime("%Y-%m-%d %H:%M"), "tiles": total,
        "parametros": {"brilho": a.brilho, "gama": a.gama, "qualidade": a.qualidade, "datas": a.datas},
    }
    if a.limites:
        info["municipios"] = [Path(f).stem for f in a.limites]
    (pasta / "info.json").write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding="utf-8")
    # contorno da área coberta, simplificado (~100 m): o app usa para saber onde há satélite próprio
    contorno = area.simplify(0.001)
    (pasta / "cobertura.geojson").write_text(json.dumps({"type": "Feature", "properties": {}, "geometry": mapping(contorno)}), encoding="utf-8")
    del nivel, mosaico
    os.remove(saida / "z14.npy")
    print(f"Pronto: {total} tiles em {pasta}  ({(time.time() - inicio) / 60:.1f} min)")


if __name__ == "__main__":
    main()
