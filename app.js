const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const STORE='northYardPickleball_v2';
const COURT_NAMES=['Court 1','Court 2','Court 3'];
const seed={tournaments:[],players:[],teams:[],courts:[],matches:[],activities:[],scoreEvents:[]};
let db=loadDB(),currentUser=null,currentPage='dashboard',activeMatch=null,bracketTournamentId=db.tournaments[0]?.id||null,scoreCategoryFilter='All categories',scoreDivisionFilter='All divisions',scoreCourtFilter='All courts';
let persistentDB=null, supabaseClient=null, cloudChannel=null, cloudSaveTimer=null, cloudReady=false, applyingCloudState=false, cloudUpdatedAt=null, cloudSaveInFlight=false;
let lastSyncVersion=Date.now();
const liveChannel=('BroadcastChannel' in window)?new BroadcastChannel('north-yard-live-updates'):null;
const dbReady=initPersistentDB();
const cloudInit=initCloud();
// Normalize local records and preserve the pickleball starting server state.
db=normalizeWorkspace(db);
function loadDB(){try{return JSON.parse(localStorage.getItem(STORE))||structuredClone(seed)}catch{return structuredClone(seed)}}
function openPersistentDB(){return new Promise((resolve,reject)=>{if(!('indexedDB' in window)){resolve(null);return}let req=indexedDB.open('NorthYardTournamentDB_v2',1);req.onupgradeneeded=()=>{let d=req.result;if(!d.objectStoreNames.contains('workspace'))d.createObjectStore('workspace')};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
async function initPersistentDB(){try{persistentDB=await openPersistentDB();if(!persistentDB)return;let saved=await new Promise((resolve,reject)=>{let tx=persistentDB.transaction('workspace','readonly'),r=tx.objectStore('workspace').get('main');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});if(saved&&saved.tournaments&&saved.players&&saved.teams&&saved.matches){db=saved;bracketTournamentId=db.tournaments[0]?.id||null}else{await persistToIndexedDB();}localStorage.setItem(STORE,JSON.stringify(db));}catch(err){console.warn('IndexedDB unavailable; using browser storage fallback.',err)}}
function persistToIndexedDB(){return new Promise((resolve,reject)=>{if(!persistentDB){resolve();return}let tx=persistentDB.transaction('workspace','readwrite');tx.objectStore('workspace').put(db,'main');tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error)})}
function save(){
 const snapshot=JSON.stringify(db);
 try{localStorage.setItem(STORE,snapshot)}catch(e){console.warn('LocalStorage backup unavailable',e)}
 persistToIndexedDB().catch(e=>console.error('Could not save IndexedDB snapshot',e));
 // Local open-tab sync remains useful when internet is unavailable.
 lastSyncVersion=Date.now();
 const message={type:'north-yard-db-update',version:lastSyncVersion,snapshot};
 if(liveChannel)liveChannel.postMessage(message);
 try{localStorage.setItem(STORE+'_live_signal',JSON.stringify({version:lastSyncVersion,snapshot}))}catch(e){}
 // Cloud persistence is queued to avoid sending a request for every rapid UI mutation.
 if(cloudReady && supabaseClient && currentUser && !applyingCloudState){
   clearTimeout(cloudSaveTimer);
   setCloudIndicator('Saving…');
   cloudSaveTimer=setTimeout(persistCloudWorkspace,350);
 }
}
function setCloudIndicator(label, state=''){
 const el=$('#liveSyncState');
 if(el){el.textContent=label;el.classList.toggle('sync-error',state==='error');}
}
async function persistCloudWorkspace(){
 if(!supabaseClient || !currentUser || applyingCloudState || cloudSaveInFlight)return;
 cloudSaveInFlight=true;
 const payload=structuredClone(db);
 try{
   const {data,error}=await supabaseClient.rpc('ny_save_workspace',{
     p_payload:payload,
     p_expected_updated_at:cloudUpdatedAt
   });
   if(error)throw error;
   if(!data?.updated_at)throw new Error('Cloud save returned no revision timestamp.');
   cloudUpdatedAt=data.updated_at;
   setCloudIndicator('Cloud · saved');
 }catch(error){
   console.error('Cloud save failed:',error);
   if(String(error.message||'').toLowerCase().includes('conflict')){
     setCloudIndicator('Cloud · conflict','error');
     try{
       const {data:latest,error:readError}=await supabaseClient.from('ny_workspace').select('payload,updated_at').eq('id',1).single();
       if(readError)throw readError;
       applyingCloudState=true;
       db=normalizeWorkspace(latest.payload);
       cloudUpdatedAt=latest.updated_at;
       await persistToIndexedDB();
       try{localStorage.setItem(STORE,JSON.stringify(db))}catch(e){}
       render();
       toast('Another device saved changes first. Latest cloud data has been loaded; please reapply your change.');
     }catch(readError){console.error('Could not reload latest cloud state:',readError);toast('Sync conflict. Refresh the page to load the latest data.')}
     finally{applyingCloudState=false;}
   }else{
     setCloudIndicator('Cloud save failed','error');
     toast('Cloud save failed. Check your internet connection and Supabase setup.');
   }
 }finally{
   cloudSaveInFlight=false;
   // If another local change occurred while the request was in flight, queue it.
   if(cloudReady && currentUser && !applyingCloudState && JSON.stringify(db)!==JSON.stringify(payload)){
     clearTimeout(cloudSaveTimer);
     cloudSaveTimer=setTimeout(persistCloudWorkspace,250);
   }
 }
}
async function initCloud(){
 try{
   const response=await fetch('/api/supabase-config',{cache:'no-store'});
   if(!response.ok)throw new Error('Supabase config endpoint is not available. Deploy the /api function and set Vercel variables.');
   const cfg=await response.json();
   if(!cfg.url||!cfg.publishableKey)throw new Error('Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY in Vercel.');
   if(!window.supabase?.createClient)throw new Error('Supabase browser library did not load.');
   supabaseClient=window.supabase.createClient(cfg.url,cfg.publishableKey);
   cloudReady=true;
   setCloudIndicator('Cloud · ready');
 }catch(err){
   console.warn('Cloud connection not configured:',err);
   setCloudIndicator('Local only','error');
 }
}
async function loadCloudWorkspace(){
 if(!supabaseClient||!currentUser)return;
 setCloudIndicator('Loading cloud…');
 const {data,error}=await supabaseClient.from('ny_workspace').select('payload,updated_at').eq('id',1).maybeSingle();
 if(error){console.error('Cloud load failed:',error);setCloudIndicator('Cloud load failed','error');throw error;}
 applyingCloudState=true;
 try{
   if(data?.payload){
     cloudUpdatedAt=data.updated_at;
     db=normalizeWorkspace(data.payload);
     await persistToIndexedDB();
     try{localStorage.setItem(STORE,JSON.stringify(db))}catch(e){}
   }else{
     // Only an administrator/staff account may initialize the shared workspace.
     if(currentUser.role==='Player')throw new Error('The shared workspace has not been initialized yet. Ask a Super Admin or Tournament Staff member to sign in first.');
     const {error:insertError}=await supabaseClient.from('ny_workspace').insert({
       id:1,payload:db,updated_at:new Date().toISOString(),updated_by:currentUser.id
     });
     if(insertError && insertError.code!=='23505')throw insertError;
     if(insertError?.code==='23505'){
       const latest=await supabaseClient.from('ny_workspace').select('payload,updated_at').eq('id',1).single();
       if(latest.error)throw latest.error;
       db=normalizeWorkspace(latest.data.payload);
       cloudUpdatedAt=latest.data.updated_at;
     }else{
       const latest=await supabaseClient.from('ny_workspace').select('updated_at').eq('id',1).single();
       if(latest.error)throw latest.error;
       cloudUpdatedAt=latest.data.updated_at;
     }
   }
 }finally{applyingCloudState=false;}
 subscribeCloudWorkspace();
 setCloudIndicator('Cloud · connected');
}

window.addEventListener('online',async()=>{
 if(!supabaseClient||!currentUser)return;
 try{await loadCloudWorkspace();if(currentUser)render();}catch(e){console.warn('Cloud reconnect refresh failed:',e)}
});
document.addEventListener('visibilitychange',async()=>{
 if(document.visibilityState!=='visible'||!supabaseClient||!currentUser)return;
 try{
   const {data,error}=await supabaseClient.from('ny_workspace').select('payload,updated_at').eq('id',1).single();
   if(error)throw error;
   if(data?.updated_at&&(!cloudUpdatedAt||new Date(data.updated_at)>new Date(cloudUpdatedAt))){
     applyingCloudState=true;
     db=normalizeWorkspace(data.payload);cloudUpdatedAt=data.updated_at;
     try{localStorage.setItem(STORE,JSON.stringify(db))}catch(e){}
     await persistToIndexedDB();render();setCloudIndicator('Cloud · refreshed');
     applyingCloudState=false;
   }
 }catch(e){applyingCloudState=false;console.warn('Cloud foreground refresh failed:',e)}
});
function normalizeWorkspace(value){
 const result={...structuredClone(seed),...(value||{})};
 for(const key of Object.keys(seed))if(!Array.isArray(result[key]))result[key]=[];
 // North Yard has exactly three assignable courts. Keep old records valid.
 result.courts=COURT_NAMES.map(name=>({name}));
 result.teams.forEach(t=>{if(!t.division)t.division='Open / Other'});
 result.matches.forEach(m=>{if(m.serverNumber==null)m.serverNumber=2;if(!m.servingSide)m.servingSide='A';if(m.scoreA==null)m.scoreA=0;if(m.scoreB==null)m.scoreB=0;if(!COURT_NAMES.includes(m.court))m.court='Court 1';});
 return result;
}
function subscribeCloudWorkspace(){
 if(!supabaseClient)return;
 if(cloudChannel)supabaseClient.removeChannel(cloudChannel);
 cloudChannel=supabaseClient.channel('north-yard-workspace-live')
  .on('postgres_changes',{event:'*',schema:'public',table:'ny_workspace',filter:'id=eq.1'},async payload=>{
    const row=payload.new;
    if(!row?.payload)return;
    if(row.updated_at && cloudUpdatedAt && new Date(row.updated_at)<=new Date(cloudUpdatedAt))return;
    if(row.updated_at)cloudUpdatedAt=row.updated_at; // Do not filter by updated_by: multiple devices may be signed in as the same Supabase user.
    applyingCloudState=true;
    try{
      db=normalizeWorkspace(row.payload);
      try{localStorage.setItem(STORE,JSON.stringify(db))}catch(e){}
      await persistToIndexedDB();
      setCloudIndicator('Cloud · updated');
      if(currentUser)render();
    }catch(err){console.error('Could not apply cloud update:',err);setCloudIndicator('Sync error','error')}
    finally{applyingCloudState=false;}
  }).subscribe(status=>{
    if(status==='SUBSCRIBED')setCloudIndicator('Cloud · live');
    else if(status==='CHANNEL_ERROR'||status==='TIMED_OUT')setCloudIndicator('Cloud · reconnecting','error');
  });
}
function receiveLiveUpdate(message){
 if(!message||message.type!=='north-yard-db-update'||!message.snapshot||message.version<=lastSyncVersion)return;
 try{
  const incoming=JSON.parse(message.snapshot);
  if(!incoming||!Array.isArray(incoming.matches))return;
  db=incoming;lastSyncVersion=message.version;
  try{localStorage.setItem(STORE,message.snapshot)}catch(e){}
  persistToIndexedDB().catch(e=>console.warn('Live snapshot could not be persisted',e));
  if(currentUser){render();const indicator=$('#liveSyncState');if(indicator)indicator.textContent='Live · synced';}
 }catch(e){console.warn('Ignored invalid live update',e)}
}
if(liveChannel)liveChannel.addEventListener('message',e=>receiveLiveUpdate(e.data));
window.addEventListener('storage',e=>{
 if(e.key===STORE+'_live_signal'&&e.newValue){try{const signal=JSON.parse(e.newValue);receiveLiveUpdate({type:'north-yard-db-update',...signal})}catch(err){}}
});
function esc(v=''){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function id(){return Math.max(0,...Object.values(db).filter(Array.isArray).flat().map(x=>Number(x.id)||0))+1}
function toast(msg){let t=$('#toast');t.textContent=msg;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2600)}
async function completeLogin(authUser){
 await dbReady;
 const {data:profile,error}=await supabaseClient.from('ny_user_profiles').select('full_name,role,active').eq('user_id',authUser.id).single();
 if(error||!profile||!profile.active){await supabaseClient.auth.signOut();throw new Error('Your account has no active North Yard role. Ask the administrator to add your profile in Supabase.')}
 currentUser={id:authUser.id,email:authUser.email,name:profile.full_name||authUser.email.split('@')[0],role:profile.role};
 await loadCloudWorkspace();
 $('#loginScreen').classList.add('hidden');$('#app').classList.remove('hidden');
 $('#userName').textContent=currentUser.name;$('#userRole').textContent=currentUser.role;
 $('#userAvatar').textContent=currentUser.name[0].toUpperCase();$('#topName').textContent=currentUser.name.split(' ')[0];$('#topAvatar').textContent=currentUser.name[0].toUpperCase();
 $('#todayDate').textContent=new Intl.DateTimeFormat('en',{weekday:'short',month:'short',day:'numeric',year:'numeric'}).format(new Date());
 render();
 if(location.hash==='#courtDisplay')go('courtDisplay');
}
$('#loginForm').addEventListener('submit',async e=>{
 e.preventDefault();
 await cloudInit;
 if(!supabaseClient){toast('Cloud connection is not configured. Check Vercel environment variables and /api setup.');return;}
 const email=$('#loginEmail').value.trim().toLowerCase(),password=$('#loginPassword').value;
 const submit=$('#loginForm button[type="submit"]');submit.disabled=true;submit.textContent='Signing in…';
 try{
   const {data,error}=await supabaseClient.auth.signInWithPassword({email,password});
   if(error)throw error;
   await completeLogin(data.user);
 }catch(err){console.error(err);toast(err.message||'Sign in failed.');}
 finally{submit.disabled=false;submit.innerHTML='Sign in <span>↗</span>';}
});
$('#logoutBtn').addEventListener('click',logout);
async function logout(){
 if(supabaseClient){await supabaseClient.auth.signOut();if(cloudChannel){await supabaseClient.removeChannel(cloudChannel);cloudChannel=null;}}
 currentUser=null;$('#app').classList.add('hidden');$('#loginScreen').classList.remove('hidden');$('#sidebar').classList.remove('open');$('#loginPassword').value='';$('#loginEmail').focus();$('#modalRoot').innerHTML='';
}
async function restoreSupabaseSession(){
 await cloudInit;
 if(!supabaseClient)return;
 const {data}=await supabaseClient.auth.getSession();
 if(data?.session?.user){try{await completeLogin(data.session.user)}catch(err){console.warn('Session restore failed:',err);toast(err.message||'Could not restore session.')}}
}$('#menuBtn').onclick=()=>$('#sidebar').classList.add('open');$('#closeSidebar').onclick=()=>$('#sidebar').classList.remove('open');$('#themeBtn').onclick=()=>{document.body.classList.toggle('dark');localStorage.setItem('nyTheme',document.body.classList.contains('dark')?'dark':'light')};if(localStorage.getItem('nyTheme')==='dark')document.body.classList.add('dark');$('#year').textContent=new Date().getFullYear();
const pageNames={dashboard:['Overview','Good morning'],tournaments:['Tournaments','Tournament management'],players:['Players','Player directory'],teams:['Teams','Team management'],matches:['Matches & Courts','Match operations'],brackets:['Brackets','Tournament brackets'],scoreboard:['Live scoreboard','Live match control'],courtDisplay:['Court & Queue Display','Live court overview'],scoring:['Score entry','Court scoring & match records'],results:['Results & stats','Tournament insights'],public:['Public tournament','Public view'],settings:['Settings','Workspace settings']};
document.addEventListener('click',e=>{const b=e.target.closest('[data-open-display]');if(!b)return;e.preventDefault();const url=new URL(location.href);url.hash='courtDisplay';const tab=window.open(url.toString(),'_blank');if(!tab)toast('Please allow pop-ups to open the Court & Queue Display in a new tab.');});
$('#nav').addEventListener('click',e=>{let b=e.target.closest('[data-page]');if(b)go(b.dataset.page)});document.addEventListener('click',e=>{let b=e.target.closest('[data-page]');if(b&&!b.closest('#nav'))go(b.dataset.page)});
function go(page){currentPage=page;$('#sidebar').classList.remove('open');$$('.nav-link').forEach(n=>n.classList.toggle('active',n.dataset.page===page));$('#crumb').textContent=pageNames[page][0].toUpperCase();$('#pageTitle').innerHTML=(page==='dashboard'?'Good morning':pageNames[page][1])+`<span class="lime">.</span>`;render()}
function canManage(){return currentUser&&currentUser.role!=='Player'}
function pageHead(title,sub,button=''){return `<div class="page-head"><div><h3>${title}</h3><p>${sub}</p></div><div class="actions">${button}</div></div>`}
function stat(label,value,foot,icon){return `<div class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-foot">${foot}</div></div>`}
function status(s){let cls=String(s).toLowerCase().replaceAll(' ','-');return `<span class="status ${cls}">${esc(s)}</span>`}
function render(){let f={dashboard:dashboard,tournaments:tournaments,players:players,teams:teams,matches:matches,brackets:brackets,scoreboard:scoreboard,courtDisplay:courtDisplay,scoring:scoring,results:results,public:publicPage,settings:settings}[currentPage]||dashboard;$('#pageContent').innerHTML=f();bindPage()}
function dashboard(){let upcoming=db.matches.filter(m=>m.status==='Upcoming').length,done=db.matches.filter(m=>m.status==='Completed').length;return `<div class="welcome-card"><div><p class="eyebrow">YOUR COURT, YOUR COMMUNITY</p><h3>Welcome to North Yard.</h3><p>Everything you need to run a great tournament, all in one place.</p></div><button class="btn" data-action="add-tournament">＋ Create tournament</button></div><div class="stats-grid">${stat('REGISTERED PLAYERS',db.players.length,'<strong>↗ Live</strong> player directory','♙')}${stat('REGISTERED TEAMS',db.teams.length,'Across all categories','♧')}${stat('ACTIVE TOURNAMENTS',db.tournaments.filter(t=>['Ongoing','Registration Open'].includes(t.status)).length,'Registration and live play','◈')}${stat('UPCOMING MATCHES',upcoming,`${done} completed matches`,'▤')}</div><div class="quick-grid"><button class="quick-action" data-action="add-player"><span>♙</span><b>Add player</b><small>Register a participant</small></button><button class="quick-action" data-action="add-team"><span>♧</span><b>Create team</b><small>Build a doubles pair</small></button><button class="quick-action" data-action="add-match"><span>▤</span><b>Schedule match</b><small>Assign a court and time</small></button><button class="quick-action" data-page="brackets"><span>⌘</span><b>View brackets</b><small>Follow the competition</small></button></div><div class="dashboard-grid"><div class="panel"><div class="panel-head"><h4>Upcoming match schedule</h4><button class="tiny-btn" data-page="matches">View all →</button></div>${db.matches.filter(m=>m.status!=='Completed').slice(0,5).map(m=>`<div class="match-row"><div class="match-time">${esc(m.court)}</div><div class="match-info"><b>${esc(m.teamA)} <span class="muted">vs</span> ${esc(m.teamB)}</b><small>${esc(m.round)} · ${esc(m.tournament)}</small></div><span class="court-tag">${esc(m.court)}</span></div>`).join('')||'<p class="muted">No upcoming matches scheduled.</p>'}</div><div class="panel"><div class="panel-head"><h4>Recent activity</h4><small>Latest updates</small></div>${db.activities.slice(0,6).map(a=>`<div class="activity-row"><span class="activity-dot"></span><div><b>${esc(a)}</b><small>North Yard workspace</small></div></div>`).join('')}</div></div>`}
function tablePage(title,sub,btn,searchPlaceholder,heads,rows,filters=''){return `${pageHead(title,sub,btn)}<div class="table-panel"><div class="table-toolbar"><input class="search" id="tableSearch" placeholder="⌕  ${searchPlaceholder}"><div class="toolbar-right">${filters}<span class="muted" style="font-size:10px">${rows.length} records</span></div></div><div style="overflow:auto"><table><thead><tr>${heads.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody id="tableBody">${rows.join('')||`<tr><td colspan="${heads.length}" class="table-empty">No records yet. Add your first record to get started.</td></tr>`}</tbody></table></div></div>`}
function tournaments(){let rows=db.tournaments.map(t=>`<tr data-search="${esc((t.name+' '+t.category+' '+t.location).toLowerCase())}"><td><strong>${esc(t.name)}</strong><small style="display:block;color:var(--muted);margin-top:3px">${esc(t.location)}</small></td><td>${esc(t.category)}</td><td>${esc(t.format)}</td><td>${esc(t.date)}</td><td>${status(t.status)}</td><td><div class="table-actions"><button class="tiny-btn" data-edit="tournament" data-id="${t.id}">Edit</button><button class="tiny-btn" data-delete="tournament" data-id="${t.id}">Delete</button></div></td></tr>`);return tablePage('Tournament management','Create and manage your competitions.',canManage()?'<button class="btn btn-primary" data-action="add-tournament">＋ New tournament</button>':'','Search tournaments...', ['TOURNAMENT','CATEGORY','FORMAT','DATE','STATUS','ACTIONS'],rows)}
function players(){let rows=db.players.map(p=>`<tr data-search="${esc((p.name+' '+p.email+' '+p.category).toLowerCase())}"><td><div class="team-chip"><span class="avatar">${esc(p.name[0])}</span><div><strong>${esc(p.name)}</strong><small style="display:block;color:var(--muted)">${esc(p.email)}</small></div></div></td><td>${esc(p.category)}</td><td>${esc(p.skill)}</td><td>${esc(p.phone)}</td><td>${status(p.status)}</td><td><div class="table-actions">${p.status==='Pending'&&canManage()?`<button class="tiny-btn" data-approve="player" data-id="${p.id}">Approve</button>`:''}<button class="tiny-btn" data-edit="player" data-id="${p.id}">Edit</button><button class="tiny-btn" data-delete="player" data-id="${p.id}">×</button></div></td></tr>`);return tablePage('Player directory','Manage player profiles, categories, and registration approvals.',canManage()?'<button class="btn btn-primary" data-action="add-player">＋ Add player</button>':'','Search players...', ['PLAYER','CATEGORY','SKILL LEVEL','CONTACT','STATUS','ACTIONS'],rows)}
function teams(){let rows=db.teams.map(t=>`<tr data-search="${esc((t.name+' '+t.captain+' '+t.category+' '+(t.division||'')).toLowerCase())}"><td><div class="team-chip"><span class="team-logo">${esc(t.name.slice(0,2).toUpperCase())}</span><strong>${esc(t.name)}</strong></div></td><td>${esc(t.captain)}</td><td>${esc(t.members)}</td><td>${esc(t.category)}</td><td><span class="division-pill">${esc(t.division||'Open / Other')}</span></td><td><div class="table-actions"><button class="tiny-btn" data-edit="team" data-id="${t.id}">Edit</button><button class="tiny-btn" data-delete="team" data-id="${t.id}">×</button></div></td></tr>`);return tablePage('Team management','Create doubles teams and assign each team to a skill division.',canManage()?'<button class="btn btn-primary" data-action="add-team">＋ Create team</button>':'','Search teams...', ['TEAM','CAPTAIN','PLAYERS','CATEGORY','SKILL DIVISION','ACTIONS'],rows)}
function matches(){let rows=db.matches.map(m=>`<tr data-search="${esc((m.tournament+' '+m.teamA+' '+m.teamB+' '+m.court).toLowerCase())}"><td><strong>#${m.id}</strong></td><td>${esc(m.tournament)}<small style="display:block;color:var(--muted)">${esc(m.round)}</small></td><td>${esc(m.teamA)} <span class="muted">vs</span> ${esc(m.teamB)}</td><td>${esc(m.court)}</td><td>${status(m.status)}</td><td><div class="table-actions"><button class="tiny-btn" data-score="${m.id}">Score</button><button class="tiny-btn" data-edit="match" data-id="${m.id}">Edit</button><button class="tiny-btn" data-delete="match" data-id="${m.id}">×</button></div></td></tr>`);let courtFilter=`<select class="filter-select" id="courtFilter"><option value="">All courts</option>${COURT_NAMES.map(c=>`<option>${esc(c)}</option>`).join('')}</select>`;return tablePage('Matches & courts','Schedule fixtures, assign courts, and keep match day on track.',canManage()?'<button class="btn btn-primary" data-action="add-match">＋ Schedule match</button>':'','Search matches...', ['MATCH','TOURNAMENT / ROUND','FIXTURE','COURT','STATUS','ACTIONS'],rows,courtFilter)}
function brackets(){
 const tournaments=db.tournaments;
 if(!tournaments.length)return `${pageHead('Tournament brackets','Create a tournament before viewing its brackets.')}<div class="panel"><p class="muted">No tournaments available.</p></div>`;
 const selected=tournaments.find(t=>String(t.id)===String(bracketTournamentId))||tournaments[0];bracketTournamentId=selected.id;
 const matchesFor=db.matches.filter(m=>m.tournament===selected.name&&m.bracketGenerated).sort((a,b)=>(a.bracketCategory||'').localeCompare(b.bracketCategory||'')||(a.bracketDivision||'').localeCompare(b.bracketDivision||'')||(a.bracketRound||1)-(b.bracketRound||1)||(a.bracketPosition||0)-(b.bracketPosition||0));
 const controls=`<div class="actions"><select class="filter-select" id="bracketTournament">${tournaments.map(t=>`<option value="${t.id}" ${String(t.id)===String(selected.id)?'selected':''}>${esc(t.name)}</option>`).join('')}</select>${canManage()?'<button class="btn btn-outline" data-page="teams">＋ Add / manage teams</button><button class="btn btn-outline" data-page="players">＋ Add / manage players</button><button class="btn btn-primary" data-action="generate-bracket">↻ Build / refresh brackets</button>':''}</div>`;
 const categoryMap=new Map();
 const addParticipant=(category,division,name,type='team')=>{if(!name)return;const key=`${category}||${division}`;if(!categoryMap.has(key))categoryMap.set(key,{category,division,participants:[]});const g=categoryMap.get(key);if(!g.participants.some(p=>p.name===name))g.participants.push({name,type});};
 db.teams.forEach(t=>addParticipant(t.category||'Open Doubles',t.division||'Open / Other',t.name,'team'));
 db.players.filter(p=>p.status==='Approved'&&String(p.category||'').toLowerCase().includes('singles')).forEach(p=>addParticipant(p.category,p.skill||'Open / Other',p.name,'player'));
 matchesFor.forEach(m=>{const key=`${m.bracketCategory||'Open Doubles'}||${m.bracketDivision||'Open / Other'}`;if(!categoryMap.has(key))categoryMap.set(key,{category:m.bracketCategory||'Open Doubles',division:m.bracketDivision||'Open / Other',participants:[]});});
 const keys=[...new Set([...categoryMap.keys(),...matchesFor.map(m=>(m.bracketCategory||'Open Doubles')+'||'+(m.bracketDivision||'Open / Other'))])].sort((a,b)=>a.localeCompare(b));
 const sections=keys.map(key=>{
  const [category,division]=key.split('||'),roster=categoryMap.get(key)?.participants||[],group=matchesFor.filter(m=>(m.bracketCategory||'Open Doubles')+'||'+(m.bracketDivision||'Open / Other')===key);
  if(!roster.length)return '';
  if(!group.length)return `<section class="division-bracket panel"><div class="panel-head"><div><span class="division-pill">${esc(category)}</span><h4 style="margin-top:8px">${esc(category)} · ${esc(division)}</h4><small>${roster.length} registered ${category.toLowerCase().includes('singles')?'players':'teams'}</small></div><span class="status upcoming">WAITING FOR BRACKET</span></div><div class="division-summary">${roster.map(p=>`<span class="division-pill">${esc(p.name)}</span>`).join('')||'<span class="muted">No teams or players registered in this category yet.</span>'}</div><p class="muted">${roster.length<2?'Add at least one more participant to generate this bracket.':'Select Build / refresh brackets to create fixtures for this category.'}</p></section>`;
  const maxRound=Math.max(...group.map(m=>Number(m.bracketRound)||1)),roundNames=group.reduce((a,m)=>{a[m.bracketRound]=m.round;return a},{}),rounds=Array.from({length:maxRound},(_,i)=>group.filter(m=>Number(m.bracketRound)===i+1)),participantCount=new Set(group.flatMap(m=>[m.teamA,m.teamB]).filter(n=>n&&n!=='TBD'&&n!=='BYE')).size,drawSize=Math.pow(2,maxRound);
  return `<section class="division-bracket panel"><div class="panel-head"><div><span class="division-pill">${esc(category)}</span><h4 style="margin-top:8px">${esc(category)} · ${esc(division)} Bracket</h4><small>${Math.max(participantCount,roster.length)} ${category.toLowerCase().includes('singles')?'players':'teams'} · ${drawSize}-slot draw · ${group.length} fixtures</small></div><span class="status upcoming">${group.filter(m=>m.status==='Completed').length}/${group.length} completed</span></div><div class="division-summary">${(roster.length?roster:[]).map(p=>`<span class="division-pill">${esc(p.name)}</span>`).join('')}</div><div class="bracket-wrap"><div class="bracket">${rounds.map((r,i)=>`<div class="bracket-round"><h4>${esc(roundNames[i+1]||`Round ${i+1}`)}</h4>${r.map(m=>{const winner=m.status==='Completed'?(Number(m.scoreA)>Number(m.scoreB)?'A':'B'):'';return `<div class="bracket-match"><div class="bracket-team ${winner==='A'?'winner':''}"><span>${esc(m.teamA)}</span><small>${m.status==='Completed'?m.scoreA:'—'}</small></div><div class="bracket-team ${winner==='B'?'winner':''}"><span>${esc(m.teamB)}</span><small>${m.status==='Completed'?m.scoreB:'—'}</small></div><div class="bracket-match-foot"><span>${status(m.status)}</span><button type="button" class="tiny-btn" data-score="${m.id}">Score</button></div></div>`}).join('')}</div>`).join('')}</div></div></section>`;
 }).join('');
 return `${pageHead('Tournament brackets','All registered teams are listed by event category, with separate brackets for Open, Mixed Doubles, Women’s Doubles, Men’s Doubles, and other events.',controls)}<div class="panel" style="margin-bottom:14px"><div class="panel-head"><div><h4>${esc(selected.name)}</h4><small>${keys.length} event categories · ${matchesFor.length} generated fixtures · ${db.teams.length} registered teams</small></div><span class="status ongoing">TOURNAMENT BRACKETS</span></div></div>${sections||'<div class="panel"><p class="muted">No teams have been registered yet. Add teams to display the event brackets.</p></div>'}`;
}
function roundLabel(index,total){let teamsInRound=Math.pow(2,total-index);if(teamsInRound===2)return 'Final';if(teamsInRound===4)return 'Semifinals';if(teamsInRound===8)return 'Quarterfinals';return `Round of ${teamsInRound}`}
function generateBracket(tournamentId){
 const tournament=db.tournaments.find(t=>t.id===Number(tournamentId));if(!tournament){toast('Choose a tournament first.');return}
 const groups={};
 const add=(category,division,participant)=>{let key=category+'||'+division;(groups[key]||(groups[key]=[])).push(participant)};
 const singles=['Men’s Singles','Women’s Singles','Mixed Singles'];
 db.teams.forEach(t=>{let category=t.category||'Open Doubles';if(category.toLowerCase().includes('singles'))return;add(category,t.division||'Open / Other',t.name)});
 db.players.filter(p=>p.status==='Approved'&&singles.includes(p.category)).forEach(p=>add(p.category,p.skill||'Open / Other',p.name));
 const valid=Object.entries(groups).filter(([key,participants])=>participants.length>=2);
 if(!valid.length){toast('Add at least two teams in a doubles category or two approved players in a singles category.');return}
 let summary=valid.map(([key,participants])=>`${key.replace('||',' · ')}: ${participants.length}`).join('\n');
 if(!confirm(`Generate separate brackets for ${tournament.name}?\n\n${summary}\n\nExisting generated brackets for this tournament will be replaced.`))return;
 db.matches=db.matches.filter(m=>!(m.tournament===tournament.name&&m.bracketGenerated));
 valid.forEach(([key,participants])=>{
  let [category,division]=key.split('||'),size=1;while(size<participants.length)size*=2;let totalRounds=Math.log2(size),slots=[...participants];while(slots.length<size)slots.push('BYE');
  let rounds=[];for(let r=0;r<totalRounds;r++){let count=size/Math.pow(2,r),fixtures=[];for(let i=0;i<count/2;i++)fixtures.push({a:r===0?slots[i*2]:'TBD',b:r===0?slots[i*2+1]:'TBD'});rounds.push(fixtures)}
  let created=[];rounds.forEach((fixtures,r)=>fixtures.forEach((f,i)=>{let m={id:id(),tournament:tournament.name,round:roundLabel(r,totalRounds),teamA:f.a,teamB:f.b,court:'Court 1',date:tournament.date||new Date().toISOString().slice(0,10),time:'09:00',scoreA:0,scoreB:0,serverNumber:2,servingSide:'A',status:'Upcoming',bracketGenerated:true,bracketCategory:category,bracketDivision:division,bracketRound:r+1,bracketPosition:i};db.matches.push(m);created.push(m)}));
  for(let r=0;r<totalRounds-1;r++){for(let i=0;i<rounds[r].length;i++){let m=created.find(x=>x.bracketRound===r+1&&x.bracketPosition===i);m.nextMatchId=created.find(x=>x.bracketRound===r+2&&x.bracketPosition===Math.floor(i/2)).id;m.nextSlot=i%2===0?'A':'B';}}
  created.filter(m=>m.bracketRound===1&&m.teamB==='BYE').forEach(m=>{m.scoreA=11;m.scoreB=0;m.status='Completed';advanceWinner(m,m.teamA)});
 });
 bracketTournamentId=tournament.id;db.activities.unshift(`Generated ${valid.length} category brackets for ${tournament.name}.`);save();render();toast(`${valid.length} separate category bracket${valid.length===1?'':'s'} generated.`);
}
function advanceWinner(match,winner){if(!match.nextMatchId)return;let next=db.matches.find(x=>x.id===match.nextMatchId);if(!next)return;let slot=match.nextSlot==='B'?'teamB':'teamA';next[slot]=winner;next.scoreA=0;next.scoreB=0;next.serverNumber=2;next.servingSide='A';next.status='Upcoming';}
function matchCategory(m){const ta=db.teams.find(t=>t.name===m.teamA),tb=db.teams.find(t=>t.name===m.teamB);return m.bracketCategory||m.category||ta?.category||tb?.category||'Open Doubles'}
function matchDivision(m){const ta=db.teams.find(t=>t.name===m.teamA),tb=db.teams.find(t=>t.name===m.teamB);return m.bracketDivision||m.division||ta?.division||tb?.division||'Open / Other'}
function scoringFilters(){const categories=[...new Set(['Open Doubles','Mixed Doubles','Women’s Doubles','Men’s Doubles','Men’s Singles','Women’s Singles','Mixed Singles',...db.teams.map(t=>t.category),...db.matches.map(matchCategory)].filter(Boolean))].sort();const divisions=[...new Set(['High Beginner','Low Beginner','Open / Other',...db.teams.map(t=>t.division),...db.matches.map(matchDivision)].filter(Boolean))].sort();return `<div class="score-entry-toolbar scoring-filter-toolbar" style="margin-bottom:14px"><label class="field">EVENT / CATEGORY<select id="scoreCategoryFilter"><option>All categories</option>${categories.map(x=>`<option ${scoreCategoryFilter===x?'selected':''}>${esc(x)}</option>`).join('')}</select></label><label class="field">SKILL DIVISION<select id="scoreDivisionFilter"><option>All divisions</option>${divisions.map(x=>`<option ${scoreDivisionFilter===x?'selected':''}>${esc(x)}</option>`).join('')}</select></label><label class="field">ASSIGNED COURT<select id="scoreCourtFilter"><option>All courts</option>${COURT_NAMES.map(x=>`<option ${scoreCourtFilter===x?'selected':''}>${x}</option>`).join('')}</select></label></div>`}
function filteredScoringMatches(){return db.matches.filter(x=>(scoreCategoryFilter==='All categories'||matchCategory(x)===scoreCategoryFilter)&&(scoreDivisionFilter==='All divisions'||matchDivision(x)===scoreDivisionFilter)&&(scoreCourtFilter==='All courts'||(x.court||'Court 1')===scoreCourtFilter)).sort((a,b)=>(a.date||'').localeCompare(b.date||'')||(a.time||'').localeCompare(b.time||''))}
function noScoringMatchesMessage(){return `<div class="panel scoring-empty-state"><h3>No matches found for these filters</h3><p class="muted">The filters are still available. Try another event, skill division, or court, or schedule a match for this selection.</p><button type="button" class="btn btn-outline" id="clearScoringFilters">Clear filters</button></div>`}
function scoring(){
 const all=filteredScoringMatches();
 let m=all.find(x=>x.id===activeMatch)||all.find(x=>x.status==='Ongoing')||all.find(x=>x.status==='Upcoming')||all[0];
 if(!m)return `${pageHead('Score entry','Dedicated court-side scoring. Every point is saved to the tournament record.')}${scoringFilters()}${noScoringMatchesMessage()}`;
 activeMatch=m.id;if(m.serverNumber==null)m.serverNumber=2;if(!m.servingSide)m.servingSide='A';
 const events=(db.scoreEvents||[]).filter(x=>x.matchId===m.id).slice().reverse().slice(0,12);
 const eventRows=events.map(x=>`<tr><td>${esc(x.time)}</td><td>${esc(x.action)}</td><td>${esc(x.scoreA)} – ${esc(x.scoreB)}</td><td>${esc(x.server||'—')}</td></tr>`).join('');
 const matchOptions=all.map(x=>`<option value="${x.id}" ${x.id===m.id?'selected':''}>${esc(x.court||'Unassigned')} · ${esc(x.teamA)} vs ${esc(x.teamB)} · ${esc(x.status)}</option>`).join('');
 const liveRows=all.map(x=>`<button class="live-match-row ${x.id===m.id?'selected':''}" data-select-match="${x.id}"><span class="live-match-main"><b>${esc(x.teamA)} <i>vs</i> ${esc(x.teamB)}</b><small>${esc(x.tournament)} · ${esc(x.court)} · ${esc(x.round)}</small></span><strong class="live-match-score">${x.scoreA??0} – ${x.scoreB??0}</strong><span class="live-match-status">${status(x.status)}</span></button>`).join('');
 return `${pageHead('Score entry','Dedicated scoring page for court staff. Changes here immediately update Live scoreboard, match records, and brackets.')}${scoringFilters()}<div class="panel score-entry-panel"><div class="score-entry-toolbar"><label class="field">SELECT MATCH<select id="scoreMatchSelect">${matchOptions}</select></label><div class="score-entry-meta"><span>${esc(m.tournament)}</span><b>${esc(m.court||'Unassigned')}</b><span>${esc(m.round||'Scheduled match')}</span></div></div><div class="score-entry-head"><div><p class="eyebrow">${esc(m.status||'UPCOMING')} · ${esc(m.date||'')}</p><h3>Live match scoring</h3><p>${esc(m.teamA)} <span class="muted">vs</span> ${esc(m.teamB)}</p></div>${status(m.status)}</div><div class="score-layout score-entry-cards"><div class="score-card ${m.servingSide==='A'?'serving':''}"><div class="team-label">SIDE A ${m.servingSide==='A'?' · SERVING':''}</div><h3>${esc(m.teamA)}</h3><div class="score-num">${m.scoreA??0}</div>${canManage()?`<div class="score-controls"><button type="button" data-point="${m.id}:A:-1" aria-label="Subtract point from side A">−</button><button type="button" data-point="${m.id}:A:1" aria-label="Add point to side A">＋</button></div>`:'<small class="muted">Read-only live score</small>'}</div><div class="score-card alt ${m.servingSide==='B'?'serving':''}"><div class="team-label">SIDE B ${m.servingSide==='B'?' · SERVING':''}</div><h3>${esc(m.teamB)}</h3><div class="score-num">${m.scoreB??0}</div>${canManage()?`<div class="score-controls"><button type="button" data-point="${m.id}:B:-1" aria-label="Subtract point from side B">−</button><button type="button" data-point="${m.id}:B:1" aria-label="Add point to side B">＋</button></div>`:'<small class="muted">Read-only live score</small>'}</div></div><div class="server-indicator"><span class="serve-dot"></span><b>${m.servingSide==='A'?esc(m.teamA):esc(m.teamB)}</b> serving · Server ${m.serverNumber||2}</div><div class="score-meta"><span>START: 0–0–2</span><span>·</span><span>PLAY TO 11</span><span>·</span><span>WIN BY 2</span></div><div class="actions" style="justify-content:center;margin-top:20px">${canManage()?'<button class="btn btn-outline" data-action="reset-score">Reset score</button><button class="btn btn-primary" data-action="finish-match">Finish match & record result</button>':'<span class="muted">Read-only match view</span>'}<button class="btn btn-light" data-page="scoreboard">Open live scoreboard ↗</button></div></div><div class="score-entry-columns"><div class="panel"><div class="panel-head"><div><h4>Point-by-point record</h4><small>Latest scoring actions for this match</small></div><span class="status ongoing">${(db.scoreEvents||[]).filter(x=>x.matchId===m.id).length} events</span></div><div style="overflow:auto"><table><thead><tr><th>TIME</th><th>SCORING ACTION</th><th>SCORE AFTER ACTION</th><th>SERVER</th></tr></thead><tbody>${eventRows||'<tr><td colspan="4" class="table-empty">No points recorded yet. Use the + buttons to begin scoring.</td></tr>'}</tbody></table></div></div><div class="panel"><div class="panel-head"><div><h4>All court matches</h4><small>Choose a fixture to score</small></div><span>${all.length} matches</span></div><div class="live-match-list">${liveRows}</div></div></div>`;
}
function scoreboard(){let all=filteredScoringMatches(),m=all.find(x=>x.id===activeMatch)||all.find(x=>x.status==='Ongoing')||all.find(x=>x.status==='Upcoming')||all[0];const displayButton='<button class="btn btn-primary" data-open-display>▦ Open Court & Queue Display ↗</button>';if(!m)return `${pageHead('Live scoreboard','All court scores in one view.',displayButton)}${scoringFilters()}${noScoringMatchesMessage()}`;activeMatch=m.id;if(m.serverNumber==null)m.serverNumber=2;if(!m.servingSide)m.servingSide='A';let matchCards=all.map(x=>`<button class="live-match-row ${x.id===m.id?'selected':''}" data-select-match="${x.id}"><span class="live-match-main"><b>${esc(x.teamA)} <i>vs</i> ${esc(x.teamB)}</b><small>${esc(x.tournament)} · ${esc(x.bracketDivision||x.round||'Match')} · ${esc(x.court)} · ${esc(x.date)} ${esc(x.time)}</small></span><strong class="live-match-score">${x.scoreA??0} <em>–</em> ${x.scoreB??0}</strong><span class="live-match-status">${status(x.status)}</span></button>`).join('');return `${pageHead('Live scoreboard','Manage the selected match and monitor every court score below.',displayButton)}${scoringFilters()}<div class="panel"><div class="panel-head"><div><h4>${esc(m.tournament)}</h4><small>${esc(m.round)} · ${esc(m.bracketDivision||'General')} · ${esc(m.court)} · ${esc(m.date)} ${esc(m.time)}</small></div>${status(m.status)}</div><div class="score-layout"><div class="score-card ${m.servingSide==='A'?'serving':''}"><div class="team-label">TEAM A ${m.servingSide==='A'?' · SERVING':''}</div><h3>${esc(m.teamA)}</h3><div class="score-num">${m.scoreA??0}</div>${canManage()?`<div class="score-controls"><button type="button" data-point="${m.id}:A:-1">−</button><button type="button" data-point="${m.id}:A:1">＋</button></div>`:'<small class="muted">Read-only live score</small>'}</div><div class="score-card alt ${m.servingSide==='B'?'serving':''}"><div class="team-label">TEAM B ${m.servingSide==='B'?' · SERVING':''}</div><h3>${esc(m.teamB)}</h3><div class="score-num">${m.scoreB??0}</div>${canManage()?`<div class="score-controls"><button type="button" data-point="${m.id}:B:-1">−</button><button type="button" data-point="${m.id}:B:1">＋</button></div>`:'<small class="muted">Read-only live score</small>'}</div></div><div class="server-indicator"><span class="serve-dot"></span><b>${m.servingSide==='A'?esc(m.teamA):esc(m.teamB)}</b> serving · Server ${m.serverNumber}</div><div class="score-meta"><span>GAME 1</span><span>·</span><span>START: 0–0–2</span><span>·</span><span>STANDARD TO 11</span><span>·</span><span>WIN BY 2</span></div><div class="actions" style="justify-content:center;margin-top:22px"><button class="btn btn-outline" data-action="select-match">Choose match</button><button class="btn btn-light" data-action="reset-score">Reset to 0–0–2</button><button class="btn btn-primary" data-action="finish-match">Finish match & advance winner →</button></div></div><div class="panel live-scoreboard-list" style="margin-top:15px"><div class="panel-head"><div><h4>All matches & live scores</h4><small>${all.length} total fixtures · scores update when points are changed</small></div><span class="status ongoing">LIVE OVERVIEW</span></div><div class="live-match-list">${matchCards||'<p class="muted">No fixtures available.</p>'}</div></div>`}
function results(){let complete=db.matches.filter(m=>m.status==='Completed');let wins={};complete.forEach(m=>{let w=m.scoreA>m.scoreB?m.teamA:m.teamB;wins[w]=(wins[w]||0)+1});let sorted=Object.entries(wins).sort((a,b)=>b[1]-a[1]);return `${pageHead('Results & statistics','Tournament performance, match history, and leaderboard.',`<button class="btn btn-outline" data-action="export-excel">↓ Export Excel workbook</button><button class="btn btn-light" data-action="export-csv">Export CSV</button>`)}<div class="stats-grid">${stat('MATCHES PLAYED',complete.length,'Completed fixtures','✓')}${stat('TEAMS COMPETING',db.teams.length,'Registered teams','♧')}${stat('PLAYERS REGISTERED',db.players.length,'Player directory','♙')}${stat('TOURNAMENTS',db.tournaments.length,'In your workspace','◈')}</div><div class="public-grid"><div class="panel"><div class="panel-head"><h4>Team leaderboard</h4><small>Wins recorded</small></div>${sorted.length?sorted.map(([n,w],i)=>`<div class="match-row"><div class="team-logo">${i+1}</div><div class="match-info"><b>${esc(n)}</b><small>${w} match win${w>1?'s':''}</small></div><strong>${w}</strong></div>`).join(''):'<p class="muted">Completed match results will appear here.</p>'}</div><div class="panel"><div class="panel-head"><h4>Match completion</h4><small>All fixtures</small></div><div class="chart-bars">${[['Completed',complete.length],['Upcoming',db.matches.filter(m=>m.status==='Upcoming').length],['Ongoing',db.matches.filter(m=>m.status==='Ongoing').length]].map(([n,v])=>`<div class="bar-col"><b>${v}</b><div class="bar" style="height:${Math.max(5,v/Math.max(1,db.matches.length)*100)}%"></div><small>${n}</small></div>`).join('')}</div></div></div><div class="table-panel" style="margin-top:16px"><div class="table-toolbar"><b>Match history</b><span class="muted" style="font-size:10px">${complete.length} completed</span></div><div style="overflow:auto"><table><thead><tr><th>FIXTURE</th><th>TOURNAMENT</th><th>FINAL SCORE</th><th>WINNER</th></tr></thead><tbody>${complete.map(m=>`<tr><td>${esc(m.teamA)} vs ${esc(m.teamB)}</td><td>${esc(m.tournament)}</td><td>${m.scoreA} – ${m.scoreB}</td><td><strong>${esc(m.scoreA>m.scoreB?m.teamA:m.teamB)}</strong></td></tr>`).join('')||'<tr><td colspan="4" class="table-empty">No completed matches yet.</td></tr>'}</tbody></table></div></div>`}

function courtDisplay(){
 const all=db.matches.filter(m=>m.status!=='Completed').sort((a,b)=>(a.date||'').localeCompare(b.date||'')||(a.time||'').localeCompare(b.time||''));
 const courtNames=[...new Set([...COURT_NAMES,...(db.courts||[]).map(c=>typeof c==='string'?c:c.name).filter(Boolean),...db.matches.map(m=>m.court).filter(Boolean)])];
 const courtCards=courtNames.map(name=>{const match=all.find(m=>(m.court||'Court 1')===name&&m.status==='Ongoing')||all.find(m=>(m.court||'Court 1')===name);const active=match&&match.status==='Ongoing';return `<article class="court-display-card ${active?'is-active':''}"><div class="court-display-head"><div class="court-display-icon">▦</div><div class="court-display-name"><h4>${esc(name)}</h4><small>${match?esc(match.bracketDivision||matchDivision(match)||'General'):'Available for next match'}</small></div><span class="court-display-state ${active?'playing':''}">${active?'● LIVE PLAY':match?'UP NEXT':'COURT OPEN'}</span></div>${match?`<div class="court-display-match"><div class="court-display-teams"><b>${esc(match.teamA)}</b><span>VS</span><b>${esc(match.teamB)}</b></div><div class="court-display-score"><strong>${match.scoreA??0}</strong><i>–</i><strong>${match.scoreB??0}</strong></div><div class="court-display-meta"><span>${esc(match.tournament||'Tournament')}</span><span>${esc(match.round||'Scheduled match')}</span></div></div>`:'<div class="court-display-empty">No match currently assigned to this court.</div>'}<div class="court-display-foot"><span>${match?esc(match.date||'Date TBA')+' · '+esc(match.time||'Time TBA'):'Ready for players'}</span><span>${match?esc(match.status):'Ready'}</span></div></article>`}).join('');
 const divisions=[...new Set(all.map(m=>matchDivision(m)||'Open / Other'))];
 const queue=divisions.map(div=>{const items=all.filter(m=>matchDivision(m)===div&&m.status!=='Ongoing');return `<section class="queue-display-group"><div class="queue-display-title"><h4>${esc(div)}</h4><span>${items.length} waiting match${items.length===1?'':'es'}</span></div>${items.length?items.map((m,i)=>`<div class="queue-display-item"><span class="queue-number">${i+1}</span><div class="queue-match-info"><b>${esc(m.teamA)} <i>vs</i> ${esc(m.teamB)}</b><small>${esc(m.court||'Court not assigned')} · ${esc(m.round||'Upcoming match')}</small></div><strong class="queue-score">${m.scoreA??0} – ${m.scoreB??0}</strong></div>`).join(''):'<p class="court-display-empty">No matches waiting in this division.</p>'}</section>`}).join('');
 return `${pageHead('Court & Queue Display','A spectator-friendly view of court activity and upcoming matches. Updates with your live tournament data.','<button class="btn btn-outline" data-page="scoreboard">← Back to Live scoreboard</button>')}<div class="court-display-banner"><div><span class="eyebrow">NORTH YARD · MATCH DAY</span><h3>Courts — Live status & match scores</h3><p>Follow active matches and see which fixtures are next in line.</p></div><span class="court-display-live"><i></i> LIVE OVERVIEW</span></div><div class="court-display-grid">${courtCards}</div><div class="queue-display-section"><div class="queue-display-heading"><div><span class="eyebrow">NEXT UP</span><h3>Match queue</h3></div><span>${all.filter(m=>m.status!=='Ongoing').length} upcoming matches</span></div>${queue||'<div class="panel"><p class="muted">No upcoming matches are queued yet.</p></div>'}</div>`;
}

function publicPage(){let t=db.tournaments[0];return `<div class="public-hero"><p class="eyebrow">NORTH YARD PICKLEBALL PRESENTS</p><h2>${esc(t?.name||'Tournament day starts here')}</h2><p>${esc(t?.description||'Follow the action, fixtures, and results.')}</p><div class="actions"><span class="status upcoming">${esc(t?.status||'Upcoming')}</span><span style="font-size:10px;color:#c6d4cb">${esc(t?.date||'Date TBA')} · ${esc(t?.location||'North Yard')}</span></div></div><div class="public-grid"><div class="panel"><div class="panel-head"><h4>Registered teams</h4><small>${db.teams.length} teams</small></div>${db.teams.map(t=>`<div class="match-row"><div class="team-logo">${esc(t.name.slice(0,2).toUpperCase())}</div><div class="match-info"><b>${esc(t.name)}</b><small>${esc(t.category)} · Captain: ${esc(t.captain)}</small></div></div>`).join('')||'<p class="muted">Teams will appear here after registration.</p>'}</div><div class="panel"><div class="panel-head"><h4>Match schedule & live results</h4><small>All courts</small></div>${db.matches.map(m=>`<div class="match-row"><div class="match-info"><b>${esc(m.teamA)} vs ${esc(m.teamB)}</b><small>${esc(m.date)} · ${esc(m.time)} · ${esc(m.court)}</small></div>${m.status==='Completed'?`<strong>${m.scoreA}–${m.scoreB}</strong>`:status(m.status)}</div>`).join('')||'<p class="muted">Schedule coming soon.</p>'}</div></div><div class="actions" style="margin-top:17px"><button class="btn btn-primary" data-action="public-register">Register for a tournament ↗</button></div>`}
function settings(){return `${pageHead('Workspace settings','Manage your account, saved tournament records, and exports.')}<div class="settings-card"><h4>Account & access</h4><p>Signed in as <b>${esc(currentUser.name)}</b> · ${esc(currentUser.role)}.</p><button class="btn btn-outline" id="switchAccount">Switch account</button></div><div class="settings-card"><h4>Data storage & exports</h4><p><b>Persistent local database:</b> Tournament records are stored in IndexedDB and survive page refreshes, browser restarts, and temporary internet loss on this device. Export a backup regularly. This browser-only login is suitable for local operation, not secure public authentication.</p><div class="actions"><button class="btn btn-primary" data-action="export-excel">↓ Download Excel tournament report</button><button class="btn btn-light" data-action="backup">Export backup JSON</button><label class="btn btn-outline" for="restoreFile">Import backup JSON</label><input id="restoreFile" type="file" accept="application/json" hidden></div></div><div class="settings-card"><h4>Clear workspace</h4><p>Remove all tournament, player, team, court, match, bracket, score history, and activity records from this browser. This cannot be undone. Export a backup first if needed.</p><button class="btn btn-danger" data-action="clear-workspace">Clear all records</button></div><div class="settings-card"><h4>Multi-device access</h4><p>Scores and tournament records synchronize across signed-in devices through Supabase Realtime. Keep this page open and connected to the internet; simultaneous edits are protected by a cloud revision check.</p></div>`}
function bindPage(){let categoryFilter=$('#scoreCategoryFilter');if(categoryFilter)categoryFilter.onchange=()=>{scoreCategoryFilter=categoryFilter.value;activeMatch=null;render()};let divisionFilter=$('#scoreDivisionFilter');if(divisionFilter)divisionFilter.onchange=()=>{scoreDivisionFilter=divisionFilter.value;activeMatch=null;render()};let courtScoreFilter=$('#scoreCourtFilter');if(courtScoreFilter)courtScoreFilter.onchange=()=>{scoreCourtFilter=courtScoreFilter.value;activeMatch=null;render()};let clearScoreFilters=$('#clearScoringFilters');if(clearScoreFilters)clearScoreFilters.onclick=()=>{scoreCategoryFilter='All categories';scoreDivisionFilter='All divisions';scoreCourtFilter='All courts';activeMatch=null;render()};let scoreSelect=$('#scoreMatchSelect');if(scoreSelect)scoreSelect.onchange=()=>{activeMatch=Number(scoreSelect.value);render()};let bracketSelect=$('#bracketTournament');if(bracketSelect)bracketSelect.onchange=()=>{bracketTournamentId=Number(bracketSelect.value);render()};let search=$('#tableSearch');if(search)search.addEventListener('input',()=>$$('#tableBody tr').forEach(r=>r.style.display=r.dataset.search?.includes(search.value.toLowerCase())?'':'none'));let cf=$('#courtFilter');if(cf)cf.onchange=()=>$$('#tableBody tr').forEach(r=>r.style.display=(!cf.value||r.textContent.includes(cf.value))?'':'none');$('#switchAccount')?.addEventListener('click',logout);$('#restoreFile')?.addEventListener('change',restoreBackup)}
document.addEventListener('click',e=>{let a=e.target.closest('[data-action]');if(a){actions(a.dataset.action);return}let edit=e.target.closest('[data-edit]');if(edit){openForm(edit.dataset.edit,Number(edit.dataset.id));return}let del=e.target.closest('[data-delete]');if(del){deleteRecord(del.dataset.delete,Number(del.dataset.id));return}let approve=e.target.closest('[data-approve]');if(approve){let p=db.players.find(x=>x.id===Number(approve.dataset.id));p.status='Approved';db.activities.unshift(`${p.name} registration approved.`);save();render();toast('Player approved.');return}let point=e.target.closest('[data-point]');if(point){if(!canManage()){toast('Only Tournament Staff and Super Admin can update scores.');return}let [mid,side,delta]=point.dataset.point.split(':');let m=db.matches.find(x=>x.id===Number(mid));if(!m)return;let n=Number(delta),scoreKey=side==='A'?'scoreA':'scoreB';if(n<0){m[scoreKey]=Math.max(0,(m[scoreKey]||0)-1)}else{if(!m.servingSide)m.servingSide='A';if(!m.serverNumber)m.serverNumber=2;if(m.servingSide===side){m[scoreKey]=(m[scoreKey]||0)+1}else if(m.serverNumber===1){m.serverNumber=2}else{m.servingSide=side;m.serverNumber=1}}if(m.status==='Upcoming')m.status='Ongoing';db.scoreEvents=db.scoreEvents||[];db.scoreEvents.push({id:Date.now()+Math.floor(Math.random()*1000),matchId:m.id,tournament:m.tournament,action:`${n>0?'Point added to':'Point removed from'} ${side==='A'?m.teamA:m.teamB}`,scoreA:m.scoreA??0,scoreB:m.scoreB??0,server:m.servingSide==='A'?`${m.teamA} · Server ${m.serverNumber}`:`${m.teamB} · Server ${m.serverNumber}`,time:new Date().toLocaleString()});db.activities.unshift(`Score updated: ${m.teamA} ${m.scoreA}–${m.scoreB} ${m.teamB}.`);save();render();return}let score=e.target.closest('[data-score]');if(score){activeMatch=db.matches.find(x=>String(x.id)===String(score.dataset.score))?.id??null;go('scoring');return}let sm=e.target.closest('[data-select-match]');if(sm){activeMatch=db.matches.find(x=>String(x.id)===String(sm.dataset.selectMatch))?.id??null;render();return}});
function actions(a){if(a.startsWith('add-')){openForm(a.slice(4));return}if(a==='generate-bracket'){generateBracket($('#bracketTournament')?.value||bracketTournamentId);return}if(a==='select-match'){let opts=db.matches.map(m=>`${m.id}: ${m.teamA} vs ${m.teamB}`).join('\n');let choice=prompt(`Enter match ID:\n${opts}`,activeMatch);if(choice&&db.matches.some(m=>m.id===Number(choice))){activeMatch=Number(choice);render()}return}if(a==='reset-score'){if(!canManage()){toast('Only Tournament Staff and Super Admin can reset scores.');return}let m=db.matches.find(x=>x.id===activeMatch);if(m&&confirm('Reset this match to the starting score 0–0–2?')){m.scoreA=0;m.scoreB=0;m.serverNumber=2;m.servingSide='A';m.status='Upcoming';db.scoreEvents=db.scoreEvents||[];db.scoreEvents.push({id:Date.now(),matchId:m.id,tournament:m.tournament,action:'Score reset',scoreA:0,scoreB:0,server:m.teamA+' · Server 2',time:new Date().toLocaleString()});save();render();toast('Score reset to 0–0–2.')}return}if(a==='finish-match'){finishMatch();return}if(a==='export-csv'){exportCSV();return}if(a==='export-excel'){exportExcel();return}if(a==='backup'){download('north-yard-backup.json',JSON.stringify(db,null,2),'application/json');toast('Backup exported.');return}if(a==='clear-workspace'){if(confirm('Permanently clear ALL tournaments, players, teams, matches, scores, brackets and activity records on this device? Export a backup first if you need to keep them.')){db=structuredClone(seed);bracketTournamentId=null;activeMatch=null;save();render();toast('Workspace cleared. You can now start with a blank tournament.')}return}if(a==='public-register'){openForm('public-player');return}}
function finishMatch(){if(!canManage()){toast('Only Tournament Staff and Super Admin can finish matches.');return}let m=db.matches.find(x=>x.id===activeMatch);if(!m)return;if(m.scoreA===m.scoreB){toast('A match cannot finish with a tie.');return}if(Math.max(m.scoreA,m.scoreB)<11||Math.abs(m.scoreA-m.scoreB)<2){if(!confirm('The score has not reached the usual win-by-two finish. Finish anyway?'))return}m.status='Completed';let winner=m.scoreA>m.scoreB?m.teamA:m.teamB;db.scoreEvents=db.scoreEvents||[];db.scoreEvents.push({id:Date.now(),matchId:m.id,tournament:m.tournament,action:`Match completed · Winner: ${winner}`,scoreA:m.scoreA,scoreB:m.scoreB,server:'—',time:new Date().toLocaleString()});db.activities.unshift(`${winner} won ${m.teamA} vs ${m.teamB} (${m.scoreA}–${m.scoreB}).`);if(m.bracketGenerated&&m.nextMatchId){advanceWinner(m,winner)}else if(!m.bracketGenerated){let next=db.matches.find(x=>x.id!==m.id&&x.tournament===m.tournament&&x.status!=='Completed'&&(x.teamA==='TBD'||x.teamB==='TBD'));if(next){if(next.teamA==='TBD')next.teamA=winner;else next.teamB=winner}}save();render();toast(`${winner} recorded as match winner${m.nextMatchId?' and advanced':''}.`)}
function openForm(type,recordId=null){if(!canManage()&&!['public-player'].includes(type)){toast('Your role does not have permission to make changes.');return}let collectionKey=type==='match'?'matches':type==='team'?'teams':type==='player'?'players':type==='tournament'?'tournaments':type+'s';let rec=recordId?db[collectionKey]?.find(x=>String(x.id)===String(recordId)):null;let title=(recordId?'Edit ':'Add ')+({tournament:'tournament',player:'player',team:'team',match:'match', 'public-player':'player registration'}[type]||type);let fields={tournament:[['name','Tournament name','text'],['description','Description','textarea'],['category','Category','select',['Open Doubles','Mixed Doubles','Women’s Doubles','Men’s Doubles','Men’s Singles','Women’s Singles','Mixed Singles']],['format','Format','select',['Single Elimination','Double Elimination','Round Robin','Pool Play','Knockout Stage']],['date','Tournament date','date'],['location','Location','text'],['max','Maximum teams / players','number'],['fee','Registration fee (PHP)','number'],['status','Status','select',['Upcoming','Registration Open','Ongoing','Completed']]],player:[['name','Full name','text'],['age','Age','number'],['gender','Gender','select',['Male','Female','Other']],['phone','Contact number','text'],['email','Email address','email'],['category','Playing category','select',['Open Doubles','Mixed Doubles','Women’s Doubles','Men’s Doubles','Men’s Singles','Women’s Singles','Mixed Singles']],['skill','Skill level','select',['Beginner','Intermediate','Advanced','Professional']],['status','Registration status','select',['Pending','Approved','Rejected']]],team:[['name','Team name','text'],['captain','Team captain','text'],['members','Players (comma separated)','text'],['category','Tournament category','select',['Open Doubles','Mixed Doubles','Women’s Doubles','Men’s Doubles']],['division','Skill division','select',['High Beginner','Low Beginner','Open / Other']]],match:[['tournament','Tournament','select',db.tournaments.map(t=>t.name)],['round','Round','select',['Round of 16','Quarterfinals','Semifinals','Finals','Pool Play','Round Robin']],['teamA','Team A','select',db.teams.map(t=>t.name)],['teamB','Team B','select',db.teams.map(t=>t.name)],['court','Assigned court','select',COURT_NAMES],['status','Match status','select',['Upcoming','Ongoing','Completed']]],'public-player':[['name','Full name','text'],['age','Age','number'],['gender','Gender','select',['Male','Female','Other']],['phone','Contact number','text'],['email','Email address','email'],['category','Playing category','select',['Open Doubles','Mixed Doubles','Women’s Doubles','Men’s Doubles','Men’s Singles','Women’s Singles','Mixed Singles']],['skill','Skill level','select',['Beginner','Intermediate','Advanced']]]};let fs=fields[type]||[];$('#modalRoot').innerHTML=`<div class="modal-backdrop" id="modalBackdrop"><div class="modal"><div class="modal-head"><h3>${title}</h3><button class="icon-btn" data-close-modal>×</button></div><form id="recordForm"><div class="modal-grid">${fs.map(([key,label,input,opts])=>`<label class="field ${input==='textarea'?'full-field':''}">${label}${input==='select'?`<select name="${key}" required>${opts.map(o=>`<option ${rec&&String(rec[key])===String(o)?'selected':''}>${esc(o)}</option>`).join('')}</select>`:input==='textarea'?`<textarea name="${key}" rows="3">${esc(rec?.[key]||'')}</textarea>`:`<input name="${key}" type="${input}" ${input==='number'?'min="0"':''} value="${esc(rec?.[key]??(key==='status'?'Pending':''))}" ${['name','date','category'].includes(key)?'required':''}>`}</label>`).join('')}</div><div class="modal-foot"><button type="button" class="btn btn-outline" data-close-modal>Cancel</button><button class="btn btn-primary" type="submit">${recordId?'Save changes':type==='public-player'?'Submit registration':'Create record'}</button></div></form></div></div>`;$('#modalBackdrop').addEventListener('click',e=>{if(e.target.id==='modalBackdrop')closeModal()});$$('[data-close-modal]').forEach(b=>b.onclick=closeModal);$('#recordForm').onsubmit=e=>{e.preventDefault();let data=Object.fromEntries(new FormData(e.currentTarget).entries());if(type==='match'&&!COURT_NAMES.includes(data.court)){toast('Choose Court 1, Court 2, or Court 3.');return}for(let k of ['age','max','fee'])if(data[k]!==undefined)data[k]=Number(data[k]);if(type==='public-player'){data.status='Pending';data.id=id();db.players.push(data);db.activities.unshift(`${data.name} submitted a player registration.`);save();closeModal();toast('Registration submitted for approval.');if(currentPage!=='public')go('public');else render();return}let arr=db[type==='match'?'matches':type==='team'?'teams':type==='player'?'players':type==='tournament'?'tournaments':type+'s'];if(!Array.isArray(arr)){toast('Could not save this record. Please refresh and try again.');return}if(type==='match'){if(!db.teams.some(t=>t.name===data.teamA)||!db.teams.some(t=>t.name===data.teamB)){toast('Select both teams from the registered teams list.');return}if(data.teamA===data.teamB){toast('A team cannot play against itself.');return}}if(recordId){const target=arr.find(x=>String(x.id)===String(recordId));if(!target){toast('This record could not be found. Refresh the page and try again.');return}Object.assign(target,data)}else{data.id=id();if(type==='match'){data.scoreA=0;data.scoreB=0;data.serverNumber=2;data.servingSide='A';data.status=data.status||'Upcoming'}arr.push(data)}db.activities.unshift(`${recordId?'Updated':'Created'} ${type}: ${data.name||[data.teamA,data.teamB].filter(Boolean).join(' vs ')||data.tournament||''}.`);save();closeModal();render();toast(`${type[0].toUpperCase()+type.slice(1)} ${recordId?'updated':'created'}.`)} }
function closeModal(){$('#modalRoot').innerHTML=''}
async function deleteRecord(type,recordId){
 if(!canManage()){toast('You do not have permission to delete records.');return}
 const key=type==='match'?'matches':`${type}s`;
 const arr=db[key];
 const rec=arr?.find(x=>String(x.id)===String(recordId));
 if(!rec){toast('This record could not be found. Refresh and try again.');return}
 const label=rec.name||(rec.teamA&&rec.teamB?`${rec.teamA} vs ${rec.teamB}`:type);
 if(!confirm(`Permanently delete ${label} from the database? This cannot be undone.`))return;
 if(!supabaseClient||!cloudReady||!currentUser){toast('Database is not connected. Nothing was deleted.');return}
 const button=document.querySelector(`[data-delete="${type}"][data-id="${recordId}"]`);
 if(button){button.disabled=true;button.textContent='…'}
 try{
   // Drain any queued workspace save before issuing the deletion write.
   clearTimeout(cloudSaveTimer);
   while(cloudSaveInFlight) await new Promise(resolve=>setTimeout(resolve,50));
   const next=structuredClone(db);
   const nextArr=next[key];
   const index=nextArr.findIndex(x=>String(x.id)===String(recordId));
   if(index<0)throw new Error('The record no longer exists in the latest workspace. Refresh and try again.');
   nextArr.splice(index,1);
   if(type==='match')next.scoreEvents=(next.scoreEvents||[]).filter(event=>String(event.matchId)!==String(recordId));
   next.activities.unshift(`Deleted ${type}: ${label}.`);
   const {data,error}=await supabaseClient.rpc('ny_save_workspace',{
     p_payload:next,
     p_expected_updated_at:cloudUpdatedAt
   });
   if(error)throw error;
   if(!data?.updated_at)throw new Error('Database did not confirm the deletion.');
   // Only update the UI/local caches after Supabase confirms the write.
   db=next;cloudUpdatedAt=data.updated_at;
   const snapshot=JSON.stringify(db);
   try{localStorage.setItem(STORE,snapshot)}catch(storageError){console.warn('Local cache update failed:',storageError)}
   await persistToIndexedDB();
   lastSyncVersion=Date.now();
   const message={type:'north-yard-db-update',version:lastSyncVersion,snapshot};
   if(liveChannel)liveChannel.postMessage(message);
   try{localStorage.setItem(STORE+'_live_signal',JSON.stringify({version:lastSyncVersion,snapshot}))}catch(storageError){}
   setCloudIndicator('Cloud · saved');
   render();
   toast(`${type[0].toUpperCase()+type.slice(1)} permanently deleted from the database.`);
 }catch(error){
   console.error(`Could not delete ${type}:`,error);
   setCloudIndicator('Cloud save failed','error');
   if(String(error.message||'').toLowerCase().includes('conflict')){
     try{await loadCloudWorkspace();render();}catch(loadError){console.error('Could not refresh after delete conflict:',loadError)}
     toast('Database changed on another device. Latest data refreshed; please try deleting again.');
   }else toast(`Delete failed: ${error.message||'Could not delete this record from the database.'}`);
   if(button){button.disabled=false;button.textContent='×'}
 }
}
function exportCSV(){let rows=[['Match ID','Tournament','Round','Team A','Team B','Court','Score A','Score B','Status'],...db.matches.map(m=>[m.id,m.tournament,m.round,m.teamA,m.teamB,m.court,m.scoreA,m.scoreB,m.status])];let csv=rows.map(r=>r.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\n');download('north-yard-match-results.csv',csv,'text/csv');toast('CSV results exported.')}
function exportExcel(){
 const stamp=new Date().toLocaleString();
 const winner=m=>m.status==='Completed'?(Number(m.scoreA)>Number(m.scoreB)?m.teamA:m.teamB):'';
 const sheets=[
  {name:'Tournament Summary',title:'NORTH YARD PICKLEBALL · TOURNAMENT REPORT',rows:[['NORTH YARD PICKLEBALL · TOURNAMENT REPORT'],['Report generated',stamp],['Tournaments',db.tournaments.length],['Registered players',db.players.length],['Registered teams',db.teams.length],['Total matches',db.matches.length],['Completed matches',db.matches.filter(m=>m.status==='Completed').length],[],['Tournament','Category','Format','Date','Location','Status','Entry Fee','Max Entries'],...db.tournaments.map(t=>[t.name,t.category,t.format,t.date,t.location,t.status,t.fee,t.max])]},
  {name:'Players',title:'PLAYER REGISTRY',rows:[['PLAYER REGISTRY'],['Player ID','Name','Age','Gender','Phone','Email','Category','Skill','Status'],...db.players.map(p=>[p.id,p.name,p.age,p.gender,p.phone,p.email,p.category,p.skill,p.status])]},
  {name:'Teams',title:'TEAM REGISTRY',rows:[['TEAM REGISTRY'],['Team ID','Team Name','Captain','Members','Category','Division'],...db.teams.map(t=>[t.id,t.name,t.captain,t.members,t.category,t.division])]},
  {name:'Match Results',title:'MATCH FIXTURES & RESULTS',rows:[['MATCH FIXTURES & RESULTS'],['Match ID','Tournament','Category','Division','Round','Team / Player A','Team / Player B','Court','Date','Time','Score A','Score B','Winner','Status'],...db.matches.map(m=>[m.id,m.tournament,m.bracketCategory||m.category||'',m.bracketDivision||m.division||'',m.round,m.teamA,m.teamB,m.court,m.date,m.time,m.scoreA??0,m.scoreB??0,winner(m),m.status])]},
  {name:'Bracket Records',title:'BRACKET PROGRESSION',rows:[['BRACKET PROGRESSION'],['Tournament','Category','Division','Round','Position','Participant A','Participant B','Score A','Score B','Winner','Status'],...db.matches.filter(m=>m.bracketGenerated).map(m=>[m.tournament,m.bracketCategory||'',m.bracketDivision||'',m.round,m.bracketPosition+1,m.teamA,m.teamB,m.scoreA??0,m.scoreB??0,winner(m),m.status])]},
  {name:'Score History',title:'POINT-BY-POINT SCORE HISTORY',rows:[['POINT-BY-POINT SCORE HISTORY'],['Timestamp','Match ID','Tournament','Action','Score A','Score B','Server'],...(db.scoreEvents||[]).map(x=>[x.time,x.matchId,x.tournament,x.action,x.scoreA,x.scoreB,x.server])] },
  {name:'Activity Log',title:'TOURNAMENT ACTIVITY LOG',rows:[['TOURNAMENT ACTIVITY LOG'],['Activity'],...db.activities.map(a=>[a])]}
 ];
 const escXml=v=>String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
 const col=n=>{let x='';for(n++;n;n=Math.floor((n-1)/26))x=String.fromCharCode(65+(n-1)%26)+x;return x};
 const xmlSheets=sheets.map((sh,si)=>{let max=Math.max(1,...sh.rows.map(r=>r.length));let rows=sh.rows.map((r,ri)=>{let cells=r.map((v,ci)=>{let ref=col(ci)+(ri+1),num=typeof v==='number'&&Number.isFinite(v);let style=ri===0?1:(ri===1&&si===0?2:0);if(v===null||v===undefined||v==='')return `<c r="${ref}" s="${style}"/>`;return num?`<c r="${ref}" s="${style}"><v>${v}</v></c>`:`<c r="${ref}" t="inlineStr" s="${style}"><is><t>${escXml(v)}</t></is></c>`}).join('');return `<row r="${ri+1}">${cells}</row>`}).join('');let widths=Array.from({length:max},(_,i)=>`<col min="${i+1}" max="${i+1}" width="${i===0?22:Math.min(34,Math.max(14,...sh.rows.slice(0,30).map(r=>String(r[i]??'').length+2)))}" customWidth="1"/>`).join('');return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths}</cols><sheetData>${rows}</sheetData><autoFilter ref="A1:${col(max-1)}${Math.max(1,sh.rows.length)}"/></worksheet>`});
 const files={'[Content_Types].xml':'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')+'</Types>', '_rels/.rels':'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>', 'xl/workbook.xml':'<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'+sheets.map((s,i)=>`<sheet name="${escXml(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')+'</sheets></workbook>', 'xl/_rels/workbook.xml.rels':'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')+'<Relationship Id="rId'+(sheets.length+1)+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>', 'xl/styles.xml':'<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="10"/><name val="Aptos"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Aptos Display"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF173D2E"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf xfId="0"/><xf xfId="0" fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf xfId="0" fontId="1" applyFont="1"/></cellXfs></styleSheet>'};
 xmlSheets.forEach((x,i)=>files[`xl/worksheets/sheet${i+1}.xml`]=x);
 const blob=makeStoredZip(files);download('North-Yard-Tournament-Records.xlsx',blob,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');toast('Formatted Excel workbook exported.');
}
function makeStoredZip(files){const enc=new TextEncoder(),parts=[],central=[];let offset=0;const crc32=data=>{let c=~0;for(let b of data){c^=b;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xEDB88320:0)}return (~c)>>>0};const u16=n=>[n&255,(n>>>8)&255],u32=n=>[n&255,(n>>>8)&255,(n>>>16)&255,(n>>>24)&255];for(const [name,content] of Object.entries(files)){let n=enc.encode(name),d=enc.encode(content),crc=crc32(d),local=new Uint8Array([...u32(0x04034b50),...u16(20),...u16(0),...u16(0),...u16(0),...u16(0),...u32(crc),...u32(d.length),...u32(d.length),...u16(n.length),...u16(0),...n,...d]);parts.push(local);central.push(new Uint8Array([...u32(0x02014b50),...u16(20),...u16(20),...u16(0),...u16(0),...u16(0),...u16(0),...u32(crc),...u32(d.length),...u32(d.length),...u16(n.length),...u16(0),...u16(0),...u16(0),...u16(0),...u32(0),...u32(offset),...n]));offset+=local.length}let csize=central.reduce((a,b)=>a+b.length,0),end=new Uint8Array([...u32(0x06054b50),...u16(0),...u16(0),...u16(central.length),...u16(central.length),...u32(csize),...u32(offset),...u16(0)]);return new Blob([...parts,...central,end],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})}
function download(name,content,type){let blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();URL.revokeObjectURL(url)}function restoreBackup(e){let file=e.target.files[0];if(!file)return;let reader=new FileReader();reader.onload=()=>{try{let parsed=JSON.parse(reader.result);if(!parsed.tournaments||!parsed.players||!parsed.teams||!parsed.matches)throw Error();db=parsed;save();render();toast('Backup restored successfully.')}catch{toast('Invalid North Yard backup file.')}};reader.readAsText(file)}

// Restore an authenticated Supabase session after the browser SDK and local store are ready.
Promise.all([dbReady,cloudInit]).then(restoreSupabaseSession).catch(err=>console.warn('Startup restore:',err));
