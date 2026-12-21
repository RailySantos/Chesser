// Key-value persistence. Postgres when DATABASE_URL is set (production); JSON file otherwise (local dev only).
const fs=require('fs');
module.exports=async function open(){
 if(process.env.DATABASE_URL){const{Pool}=require('pg');const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.PGSSL==='0'?false:{rejectUnauthorized:false}});
  await pool.query('create table if not exists kv(k text primary key,v jsonb not null)');
  return{get:async k=>(await pool.query('select v from kv where k=$1',[k])).rows[0]?.v??null,
   set:async(k,v)=>{await pool.query('insert into kv(k,v) values($1,$2) on conflict(k) do update set v=$2',[k,JSON.stringify(v)])},
   list:async pre=>(await pool.query('select v from kv where k like $1',[pre+'%'])).rows.map(r=>r.v)}}
 const file=process.env.DATA_FILE||'./data.json';let d={};try{d=JSON.parse(fs.readFileSync(file,'utf8'))}catch{}
 const flush=()=>{fs.writeFileSync(file+'.tmp',JSON.stringify(d));fs.renameSync(file+'.tmp',file)};
 return{get:async k=>d[k]??null,set:async(k,v)=>{d[k]=JSON.parse(JSON.stringify(v));flush()},list:async pre=>Object.keys(d).filter(k=>k.startsWith(pre)).map(k=>d[k])}}
