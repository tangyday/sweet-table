// Firebase email/password authentication and account-scoped journal sync.
const cfg=window.SWEET_TABLE_CONFIG||{}, f=cfg.firebase||{}, appUI=window.sweetTableApp;
const $=id=>document.getElementById(id), hide=(id,yes)=>$(id).classList.toggle('hidden',yes);
const readyConfig=!!(f.apiKey&&f.authDomain&&f.projectId&&f.appId);
let auth, db, A, F, user=null, epoch=0, authMode='login', signupConsent=false, connected=false, deleting=false;
let lastView=null, dirty=new Map(), changes=0, saving=false, saveError=false, unsub=[], pullTimer, syncWaiters=[];
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b), clone=o=>JSON.parse(JSON.stringify(o));
const consentVersion='2026-12-30-v1';
const consentOk=()=>$('consent-terms').checked&&$('consent-health').checked&&$('consent-transfer').checked;
const message=(msg)=>{$('auth-status').textContent=msg;hide('auth-status',!msg)};
function syncStatus(msg,error=false){$('sync-text').textContent=msg;hide('sync-retry',!error);hide('storage-warning',!error)}
function failText(e){let c=e?.code||'';if(c.includes('invalid-credential')||c.includes('wrong-password'))return '이메일 또는 비밀번호를 확인해 주세요.';if(c.includes('email-already-in-use'))return '이미 가입된 이메일이에요. 로그인해 주세요.';if(c.includes('weak-password'))return '비밀번호를 8자 이상으로 설정해 주세요.';if(c.includes('network')||c.includes('unavailable'))return '인터넷 연결을 확인하고 다시 시도해 주세요.';if(c.includes('permission-denied'))return '서버 접근 권한을 확인해 주세요.';if(c.includes('too-many-requests'))return '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.';return '처리하지 못했어요. 잠시 후 다시 시도해 주세요.'}
function setMode(mode){authMode=mode;$('auth-error').textContent='';const isSign=mode==='signup',isConsent=mode==='consent';$('auth-login').classList.toggle('selected',mode==='login');$('auth-signup').classList.toggle('selected',isSign);hide('signup-fields',!(isSign||isConsent));$('auth-confirm').closest('.field').classList.toggle('hidden',!isSign);$('auth-email').closest('.field').classList.toggle('hidden',isConsent);$('auth-pass').closest('.field').classList.toggle('hidden',isConsent);$('auth-login').parentElement.classList.toggle('hidden',isConsent);hide('auth-reset',mode!=='login');$('auth-pass').autocomplete=isSign?'new-password':'current-password';$('auth-submit').textContent=isSign?'회원가입':isConsent?'동의하고 시작하기':'로그인';for(const id of ['consent-terms','consent-health','consent-transfer'])$(id).checked=false}
function lock(msg){document.body.classList.add('auth-locked');message(msg);connected=false;hide('auth-form',true);hide('auth-retry',true);hide('auth-switch',true)}
function loginForm(){lock('');setMode('login');hide('auth-form',false);$('auth-pass').value='';$('auth-confirm').value=''}
function stopListeners(){unsub.forEach(fn=>fn());unsub=[];clearTimeout(pullTimer)}
function refs(uid){return {account:F.doc(db,'sweetTableUsers',uid),settings:F.doc(db,'sweetTableUsers',uid,'settings','profile'),days:F.collection(db,'sweetTableUsers',uid,'days')}}
async function readRemote(uid){let r=refs(uid);let [sd,dd]=await Promise.all([F.getDocFromServer(r.settings),F.getDocsFromServer(r.days)]);let out=appUI.defaults();if(sd.exists()){const d=sd.data();out.goal=d.goal;out.goals=d.goals}dd.forEach(d=>{out.days[d.id]=d.data().entries});return appUI.clean(out)}
async function saveConsent(u){await F.setDoc(refs(u.uid).account,{consentVersion,consentTerms:true,consentHealth:true,consentTransfer:true,consentedAt:F.serverTimestamp(),deleting:false})}
async function handleUser(u){
 const token=++epoch;stopListeners();user=u;connected=false;dirty.clear();lastView=null;saving=false;saveError=false;deleting=false;appUI.clear();$('account-email').textContent='';
 if(!u){loginForm();return}lock('계정과 기록을 불러오는 중이에요…');hide('auth-switch',false);
 try{
  let account=await F.getDocFromServer(refs(u.uid).account);
  if(token!==epoch)return;
  if(!account.exists()){
    if(signupConsent){signupConsent=false;await saveConsent(u)}
    else{setMode('consent');message('개인정보 및 식사 기록 처리 동의가 필요해요.');hide('auth-form',false);return}
  }else if(account.data().deleting===true){message('계정 삭제가 완료되지 않았어요. 다시 로그인한 계정으로 삭제를 완료해 주세요.');hide('auth-switch',false);openDelete();return}
  if(token!==epoch)return;
  let remote=await readRemote(u.uid);
  if(token!==epoch)return;
  appUI.replaceState(remote);lastView=clone(remote);connected=true;$('account-email').textContent=u.email||'';document.body.classList.remove('auth-locked');syncStatus('✓ 서버 기록 연결됨');$('auth-email').value='';$('auth-pass').value='';$('auth-confirm').value='';
  const r=refs(u.uid);
  const onChange=()=>{if(token!==epoch||!connected||deleting)return;clearTimeout(pullTimer);pullTimer=setTimeout(()=>pull(false),500)};
  const onError=()=>{if(token===epoch)syncStatus('서버 연결 상태를 확인해 주세요.',true)};
  unsub=[F.onSnapshot(r.days,onChange,onError),F.onSnapshot(r.settings,onChange,onError)];
  if(new URLSearchParams(location.search).has('delete')){appUI.openSettings();openDelete()}
 }catch(e){if(token!==epoch)return;message(failText(e));hide('auth-retry',false);hide('auth-switch',false)}
}
async function pull(manual){if(!user||!connected||deleting)return;if(dirty.size||saving||appUI.isEditing()){if(manual)appUI.toast('저장 또는 편집을 마친 뒤 새로고침해 주세요.');return}
 const token=epoch, revision=changes;
 try{const remote=await readRemote(user.uid);if(token!==epoch||revision!==changes||dirty.size||saving||appUI.isEditing())return;lastView=clone(remote);if(!eq(appUI.getState(),remote))appUI.replaceState(remote);syncStatus('✓ 서버 기록 동기화됨');if(manual)appUI.toast('서버 기록을 불러왔어요.')}catch(e){if(token===epoch){syncStatus('서버 연결 상태를 확인해 주세요.',true);if(manual)appUI.toast(failText(e))}}}
function enqueue(next){
 if(!connected||!user||deleting||!lastView)return false;
 try{next=appUI.clean(next)}catch(e){return false}
 if(!eq({goal:next.goal,goals:next.goals},{goal:lastView.goal,goals:lastView.goals}))dirty.set('settings',++changes);
 for(let k of new Set([...Object.keys(next.days),...Object.keys(lastView.days)])){if(!eq(next.days[k],lastView.days[k]))dirty.set(k,++changes)}
 lastView=clone(next);if(dirty.size){syncStatus('☁ 서버에 저장 중…');drain()}return true
}
async function drain(){
 if(saving||!user||!connected||deleting||!dirty.size)return;
 const token=epoch, uid=user.uid; saving=true;saveError=false;
 try{
  while(dirty.size&&token===epoch){
   const snap=clone(lastView), chunk=[...dirty.entries()].slice(0,350), r=refs(uid), batch=F.writeBatch(db);
   for(const [key] of chunk){if(key==='settings'){batch.set(r.settings,{goal:snap.goal,goals:snap.goals})}else {const ref=F.doc(r.days,key), data=snap.days[key];if(!data||!data.length)batch.delete(ref);else batch.set(ref,{entries:data})}}
   await batch.commit();if(token!==epoch)return;for(const [key,revision] of chunk)if(dirty.get(key)===revision)dirty.delete(key);
  }
  if(token===epoch){syncStatus('✓ 서버 저장 완료');resolveWaiters(true)}
 }catch(e){if(token===epoch){saveError=true;syncStatus('아직 저장되지 않았어요. 다시 저장해 주세요.',true);resolveWaiters(false)}}finally{if(token===epoch){saving=false;if(dirty.size&&!saveError&&!deleting)drain()}}
}
function resolveWaiters(ok){syncWaiters.splice(0).forEach(fn=>fn(ok))}
function flush(){if(!dirty.size&&!saving)return Promise.resolve(true);if(saveError){drain()}return new Promise(resolve=>{let timer=setTimeout(()=>resolve(false),12000);syncWaiters.push(ok=>{clearTimeout(timer);resolve(ok)})})}
window.sweetTableCloud={canSave:()=>!!user&&connected&&!deleting,enqueue};
$('auth-login').onclick=()=>setMode('login');$('auth-signup').onclick=()=>setMode('signup');
$('auth-form').onsubmit=async e=>{
 e.preventDefault();if(!auth)return;let email=$('auth-email').value.trim(),pass=$('auth-pass').value;let submit=$('auth-submit');submit.disabled=true;$('auth-error').textContent='';
 try{
  if(authMode==='consent'){if(!consentOk())throw new Error('필수 동의를 모두 확인해 주세요.');if(!auth.currentUser)throw new Error('다시 로그인해 주세요.');await saveConsent(auth.currentUser);await handleUser(auth.currentUser);return}
  if(!email||!pass||!$('auth-email').checkValidity())throw new Error('이메일과 비밀번호를 확인해 주세요.');
  if(authMode==='signup'){if(pass.length<8)throw new Error('비밀번호를 8자 이상으로 설정해 주세요.');if(pass!==$('auth-confirm').value)throw new Error('비밀번호 확인이 일치하지 않아요.');if(!consentOk())throw new Error('필수 동의를 모두 확인해 주세요.');signupConsent=true;await A.createUserWithEmailAndPassword(auth,email,pass)}
  else await A.signInWithEmailAndPassword(auth,email,pass)
 }catch(e){signupConsent=false;$('auth-error').textContent=e.code?failText(e):e.message}finally{submit.disabled=false}
};
$('auth-reset').onclick=async()=>{if(!auth)return;const e=$('auth-email');if(!e.value.trim()||!e.checkValidity()){$('auth-error').textContent='가입한 이메일 주소를 먼저 입력해 주세요.';return}try{await A.sendPasswordResetEmail(auth,e.value.trim());$('auth-error').textContent='가입된 이메일이라면 비밀번호 재설정 안내가 발송돼요.'}catch(x){$('auth-error').textContent=x.code?.includes('user-not-found')?'가입된 이메일이라면 비밀번호 재설정 안내가 발송돼요.':failText(x)}};
$('auth-retry').onclick=()=>auth?.currentUser?handleUser(auth.currentUser):location.reload();
$('auth-switch').onclick=()=>auth&&A.signOut(auth);
$('sync-retry').onclick=()=>dirty.size?drain():pull(true);
$('account-refresh').onclick=()=>pull(true);
$('account-logout').onclick=async()=>{if(!user)return;if(!(await flush())){appUI.toast('저장되지 않은 기록이 있어요. 먼저 다시 저장해 주세요.');return}try{await A.signOut(auth)}catch(e){appUI.toast(failText(e))}};
function openDelete(){if(!user)return;$('account-delete-modal').classList.add('open');$('delete-pass').value='';$('delete-confirm').checked=false;$('delete-error').textContent='';document.body.style.overflow='hidden'}
function closeDelete(){if(deleting)return;$('account-delete-modal').classList.remove('open');document.body.style.overflow=''}
$('account-delete').onclick=openDelete;$('cancel-delete').onclick=closeDelete;
$('account-delete-modal').onclick=e=>{if(e.target===$('account-delete-modal'))closeDelete()};
$('account-delete-form').onsubmit=async e=>{
 e.preventDefault();if(!user||deleting||!$('delete-confirm').checked||!$('delete-pass').value)return;
 if(!confirm('달콤한 식탁의 계정 및 식사 기록을 영구 삭제할까요?'))return;
 const u=user, uid=u.uid, button=$('delete-submit');button.disabled=true;
 try{
  if(connected&&!(await flush()))throw new Error('저장 대기 중인 기록이 있어요. 먼저 저장을 완료해 주세요.');
  await A.reauthenticateWithCredential(u,A.EmailAuthProvider.credential(u.email,$('delete-pass').value));
  deleting=true;connected=false;stopListeners();const r=refs(uid);
  const existing=await F.getDocFromServer(r.account);if(existing.exists())await F.updateDoc(r.account,{deleting:true});
  const docs=await F.getDocsFromServer(r.days);
  for(let i=0;i<docs.docs.length;i+=350){const batch=F.writeBatch(db);for(let d of docs.docs.slice(i,i+350))batch.delete(d.ref);await batch.commit()}
  await F.deleteDoc(r.settings);
  await F.deleteDoc(r.account);
  await A.deleteUser(u);
  deleting=false;closeDelete();location.replace('./index.html')
 }catch(err){deleting=false;$('delete-error').textContent=(err.code?failText(err):err.message)+' 일부 삭제가 진행됐을 수 있어요. 다시 시도하거나 계정 삭제 안내의 연락처로 문의해 주세요.'}finally{button.disabled=false}
};
window.addEventListener('focus',()=>{if(connected)pull(false)});document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&connected)pull(false)});
window.addEventListener('beforeunload',e=>{if(dirty.size||saving){e.preventDefault();e.returnValue=''}});
if(!readyConfig){lock('아직 Firebase 프로젝트 설정이 연결되지 않았어요. 운영자가 config.js를 설정하면 회원가입과 로그인을 사용할 수 있어요.')}
else {
 try{
  const base='https://www.gstatic.com/firebasejs/13.5.1/';
  const [core,authSDK,fireSDK]=await Promise.all([import(base+'firebase-app.js'),import(base+'firebase-auth.js'),import(base+'firebase-firestore.js')]);A=authSDK;F=fireSDK;
  const firebaseApp=core.initializeApp(f);auth=A.getAuth(firebaseApp);auth.languageCode='ko';db=F.getFirestore(firebaseApp);
  await A.setPersistence(auth,A.browserLocalPersistence);A.onAuthStateChanged(auth,handleUser,()=>{lock('로그인 연결을 확인해 주세요.');hide('auth-retry',false)});
 }catch(e){lock('로그인 서비스에 연결할 수 없어요. 인터넷 및 Firebase 설정을 확인해 주세요.');hide('auth-retry',false)}
}
