function U1(options){this.options=options}
function G2(client,dir){this.client=client;this.dir=dir}
function sH(views,connection){this.views=views;this.connection=connection}
function I1(uri){return"doc:"+uri}
var calls=[];
function activate(){let m="connection",j="views",q="q";let G=new sH(j,q);return G}
var host={hostedManager:"manager0",projectCatalog:"catalog0",appServerClient:"client0",workspaceStoragePath:"storage0",globalStateService:"state0",
registerAppHostSessionForWebview(t,r,n){let{webview:o}=t;return new U1({appServerManagers:this.hostedManager,worktrees:o,projectCatalog:this.projectCatalog,workspaceRoots:new G2(this.appServerClient,this.workspaceStoragePath),applicationState:this.globalStateService,openIn:this.openIn,gitRepository:null})},
resolveCustomEditor(t,r,n){let o=I1(t.uri);calls.push(o);return o},
async handleMessage(t,r){switch(r.type){case"open-in-browser":{calls.push("browser");break}case"open-vscode-command":{calls.push("command");break}case"navigate-in-new-editor-tab":{calls.push("new-tab");break}case"codex-app-server-restart":{calls.push("restart");break}case"view-focused":{calls.push("focused");break}}}};
function GKe(e,t,r){let o={CODEX_X:"1"},l="path";let u={...process.env,...o,PATH:l,RUST_LOG:"warn",CODEX_INTERNAL_ORIGINATOR_OVERRIDE:"codex_vscode"},c=u;return c}
class hC{async discardConversationFromCache(t){return t}async forkConversationFromLatest(t){return t}async forkConversationFromTurn(t){return t}}
var Ho={commands:{async executeCommand(command,y){calls.push([command,y.fsPath])}}};
host.openIn={async open({path:t,line:r,column:n,cwd:o,target:i}){let s=i==="fileManager",l=r,f=async y=>{try{if(s)return await Ho.commands.executeCommand("revealFileInOS",y),!0;if(l==null)calls.push("preview");else calls.push("split");return !0}catch{return !1}};return{success:await f({fsPath:t})}}};
