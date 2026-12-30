'use strict';
const vscode=require('vscode');
const path=require('node:path');
const {compile,preview}=require('./compiler.cjs');
function activate(context){
  let panel, uri;
  const refresh=async(doc)=>{if(!panel||!doc||doc.uri.toString()!==uri?.toString())return;
    try{panel.webview.html=preview(compile(doc.getText()).root);}
    catch(e){panel.webview.html='<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'"></head><body><pre>'+String(e.message).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'})[c])+'</pre></body></html>';}
  };
  context.subscriptions.push(vscode.commands.registerCommand('lvglForge.preview',async()=>{
    const doc=vscode.window.activeTextEditor?.document;
    if(!doc||doc.languageId!=='html')return vscode.window.showWarningMessage('Open an LVGL Forge HTML file first.');
    uri=doc.uri;if(!panel){panel=vscode.window.createWebviewPanel('lvglForgePreview','LVGL Forge Preview',vscode.ViewColumn.Beside,{enableScripts:false,localResourceRoots:[]});panel.onDidDispose(()=>{panel=undefined;uri=undefined;});}
    panel.reveal(vscode.ViewColumn.Beside,true);await refresh(doc);
  }),vscode.workspace.onDidChangeTextDocument(e=>{void refresh(e.document);}),vscode.commands.registerCommand('lvglForge.compile',async()=>{
    try{
      const doc=vscode.window.activeTextEditor?.document;if(!doc||doc.languageId!=='html'||doc.uri.scheme!=='file')throw Error('Open a saved HTML file first.');
      const result=compile(doc.getText());
      const target=await vscode.window.showOpenDialog({canSelectFiles:false,canSelectFolders:true,canSelectMany:false,openLabel:'Select output directory'});
      if(!target)return;
      const outputs=[['ui.h',result.header],['ui.c',result.code],['preview.html',preview(result.root)]];
      let exists=false;for(const [name] of outputs){try{await vscode.workspace.fs.stat(vscode.Uri.joinPath(target[0],name));exists=true;}catch{}}
      if(exists&&await vscode.window.showWarningMessage('Overwrite existing generated files?',{modal:true},'Overwrite')!=='Overwrite')return;
      for(const [name,contents] of outputs)await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(target[0],name),Buffer.from(contents));
      vscode.window.showInformationMessage('Generated LVGL UI. Enable fonts: '+result.fonts.join(', '));
    }catch(e){vscode.window.showErrorMessage('LVGL Forge: '+e.message);}
  }));
}
module.exports={activate,deactivate(){}};
