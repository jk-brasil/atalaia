import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(process.argv[3] || "data/atalaia.db");
for (const sql of process.argv[2].split(";").filter(s=>s.trim())) { console.log("> "+sql.trim()); console.table(db.prepare(sql).all()); }
