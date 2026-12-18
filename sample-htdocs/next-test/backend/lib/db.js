import mysql from 'mysql2/promise';
const config={host:process.env.DB_HOST||'127.0.0.1',port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME};
let ready;
async function setup(){if(!config.user||!config.password||!config.database)throw new Error('Provision a project database from JSampp Portal first');const pool=mysql.createPool({...config,connectionLimit:5});try{await pool.query('CREATE TABLE IF NOT EXISTS todos (id INT AUTO_INCREMENT PRIMARY KEY, title VARCHAR(200) NOT NULL)');return pool;}catch(e){await pool.end();throw e;}}
export const db=()=> (ready??=setup().catch(e=>{ready=undefined;throw e;}));
