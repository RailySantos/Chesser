// Single source of truth: the rules engine lives in web/index.html between /*ENGINE*/ markers.
const fs=require('fs'),path=require('path');
const html=fs.readFileSync(path.join(__dirname,'../web/index.html'),'utf8');
const m=html.match(/\/\*ENGINE\*\/([\s\S]*?)\/\*ENDENGINE\*\//);if(!m)throw new Error('engine markers not found');
fs.writeFileSync(path.join(__dirname,'../server/engine.js'),'// GENERATED from web/index.html by scripts/sync-engine.js - do not edit.\n'+m[1]+'\nmodule.exports={fresh,tryMove,legal,attacked,canMove,sqn};\n');
console.log('server/engine.js updated');
