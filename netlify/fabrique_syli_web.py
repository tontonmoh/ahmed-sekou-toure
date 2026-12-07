# -*- coding: utf-8 -*-
# Fabrique netlify/syli/data.json pour Syli sur le site, à partir du moteur de test (app/syli_app.py).
# Usage : python3 fabrique_syli_web.py "<dossier 04 - AGENT SYLI>" "<dossier du dépôt ahmed-sekou-toure>"
# La réserve Lewin n'est PAS incluse : le dépôt est public et la biographie de Lewin n'est pas libre de droits.
import sys, os, json
agent, depot = sys.argv[1], sys.argv[2]
sys.path.insert(0, os.path.join(agent, "app")); sys.argv = ["x"]
import syli_app as S

P = []
for p in S.charge():
    if p["collection"] == "reserve": continue
    if p["collection"] != "onu" and (p["attribution"].startswith("texte non signé") or p["attribution"].startswith("document")):
        p["attribution"] = "Sékou Touré"  # décision de Moh, 07/12/2026
    q = {"c": p["collection"], "t": p["tome"], "d": int(p.get("page_debut") or 0), "f": int(p.get("page_fin") or p.get("page_debut") or 0), "a": p["attribution"], "x": p["texte"]}
    if p.get("titre"): q["ti"] = p["titre"]
    if p["collection"] == "onu": q["pd"], q["pf"] = p.get("par_debut"), p.get("par_fin")
    if p.get("incertain"): q["inc"] = 1
    if p.get("lacune"): q["lac"] = 1
    if p.get("langue") == "en": q["en"] = 1
    if p.get("date_texte"): q["dt"] = p["date_texte"]
    P.append(q)
sortie = os.path.join(depot, "netlify", "syli", "data.json")
os.makedirs(os.path.dirname(sortie), exist_ok=True)
json.dump({"sys": S.systeme(), "P": P}, open(sortie, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(len(P), "passages ;", os.path.getsize(sortie) // 1024, "Ko ->", sortie)
