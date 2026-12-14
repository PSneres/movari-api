import { getPool } from "#database/pool";
import { readdirSync, readFileSync } from "fs";

const CREATE_SCHEMA_MIGRATIONS_SQL =  `CREATE TABLE IF NOT EXISTS schema_migrations(
 name TEXT,
 applied_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),

 CONSTRAINT pk_schema_migrations_name PRIMARY KEY (name)
)`

const IMPLEMENT_SCHEMA_MIGRATIONS = `INSERT INTO schema_migrations(name) values ($1);`

const PATH = "./migrations"

let transactionStarted = false;
async function runMigrations() {
    const pool = await getPool();
    const client = await pool.connect();

    try {  
        await client.query(CREATE_SCHEMA_MIGRATIONS_SQL);

        const migrationsFiles = readdirSync(PATH).filter((name) => name.endsWith(".sql")).sort();
        for (const fileName of migrationsFiles) {
            const name = fileName.replace(/\d+\_|\.sql/g, "");

            const { rows } = await client.query("SELECT EXISTS (SELECT name FROM schema_migrations WHERE name = $1)", [name]);
            
            if (rows[0].exists) {
                console.log(`${name} (${fileName}) already exists in schema_migrations. Skipping...`);
                continue;
            }
            const fileSQL = readFileSync(`${PATH}/${fileName}`, "utf-8");
            
            await client.query("BEGIN");
            transactionStarted = true;
            
            await client.query(fileSQL);
            await client.query(IMPLEMENT_SCHEMA_MIGRATIONS, [name]);
            await client.query("COMMIT");

            transactionStarted = false

            console.log(`${name} (${fileName}) registered successfully.`);
        }

    } catch (err) {
        if (transactionStarted) {
            await client.query("ROLLBACK");
            
            console.error("MIGRATIONS_ERROR: Cannot compelte migrations.");
            process.exitCode = 1;
        }
        
        throw err;
    } finally {
        await client.release();
        await pool.end();
    }
}

runMigrations();