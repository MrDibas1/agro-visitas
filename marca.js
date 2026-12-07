/* Marca deste app. Gerado por tools/montar.py a partir de marcas/<id>/marca.json; não edite à mão.
   O arquivo do repositório é o da Visita Técnica, para o app rodar localmente sem build. */
window.MARCA = {"id": "visita-tecnica", "nome": "Visita Técnica", "nomeCurto": "Visitas", "recursos": {}};
// Feature só de algumas marcas: if (temRecurso('nome')) { ... } e "recursos": {"nome": true} no marca.json
window.temRecurso = id => !!(window.MARCA.recursos || {})[id];
