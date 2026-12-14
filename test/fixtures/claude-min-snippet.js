a;isSpeechToTextEnabled(){if(X.env.remoteName||this.isConfined())return!1;b;includePartialMessages:!X.env.remoteName,c
let q=sn().map((t)=>t.uri.fsPath);
let h=this.setupPanel(p,e,t,f,s===!0,a,l);if(i===!0)this.panelUse.delete(p);
setupPanel(e,t,n,r,o,s=!1,i=!1){this.panelFullEditor.set(e,!!r);let l=0,d=sn().map((y)=>y.uri.fsPath),c=tl(d),u=1}
else if(e.request.type==="new_conversation_tab"){if(e.request.sessionId!==void 0)return{type:"new_conversation_tab_response"};return await Xi("claude-vscode.editor.open")}else if(e.request.type==="open_in_editor"&&e.request.sessionId===void 0&&!e.request.newSessionGroupId)return await Zo("claude-vscode.sessionsView.newSession"),{type:"open_in_editor_response"};else if(e.request.type==="open_in_editor"){if(e.request.sessionId!==void 0&&!Zv(e.request.sessionId))return{type:"open_in_editor_response"};return await Xi("claude-vscode.editor.open")}
get includeProgrammaticSessions(){return!0}
get includeProgrammaticSessions(){return Boolean(at("claudeProcessWrapper"))}
case"open_file":{let{filePath:n,location:r}=e.request,s=n;if(s===null)this.warnCouldNotOpen(n);else this.openFile(s,r,{cwd:c,workedOn:i});return{type:"open_file_response"}}
class Is{cwd;channels=new Map;heldSend=void 0}
async openFile(e,t,n){let o=e;if(o=un.resolve(o),n?.isOnlyRevealed){return}let s=J.Uri.file(o),i=!0;try{if(Ps.statSync(o).isDirectory()){return}}catch(p){i=!1}let l;try{l=this.panelTab?.viewColumn}catch{}J.window.showTextDocument(s,{})}
class P{sessionPanels=new Map;resolveTeleportedCopy(e){return this.teleports?.get(e)??e}}
var xm="_claude_fs_right",Jl="_claude_vscode_fs_right";
class Q{panelComms=new Map;panelLastReportedSession=new WeakMap;farewell(e){this.panelLastReportedSession.delete(e)}report(e,y){let D=0;this.panelLastReportedSession.set(e,y);let I=0}}
case"open_folder":return{type:"open_folder_response",opened:await this.openFolderPicker(e.request.reopenWith)};
case"open_folder_in_new_window":return await this.openFolderInNewWindow(e.request.folderPath),{type:"open_folder_in_new_window_response"};
