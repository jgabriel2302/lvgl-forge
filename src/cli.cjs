'use strict';
const fs=require('node:fs'),path=require('node:path');
const {compile,preview}=require('./compiler.cjs');
try{
  const [cmd,input,output]=process.argv.slice(2);
  if(!['compile','validate','preview'].includes(cmd)||!input)throw Error('Usage: node src/cli.cjs <compile|validate|preview> input.html [output]');
  const result=compile(fs.readFileSync(input,'utf8'));
  if(cmd==='compile'){
    const dir=output||path.join(path.dirname(input),'generated');
    fs.mkdirSync(dir,{recursive:true});
    for(const [name,content] of [['ui.h',result.header],['ui.c',result.code],['preview.html',preview(result.root)]])fs.writeFileSync(path.join(dir,name),content);
    console.log('Generated '+dir+'; fonts: '+result.fonts.join(', ')+'; actions: '+result.actions.join(', '));
  }else if(cmd==='preview'){if(!output)throw Error('Preview requires output file');fs.writeFileSync(output,preview(result.root));}
  else console.log(JSON.stringify({valid:true,fonts:result.fonts,actions:result.actions}));
}catch(e){console.error(e.message);process.exitCode=1;}
