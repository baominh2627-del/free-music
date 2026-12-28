const audio = document.querySelector('#audio');
const fileInput = document.querySelector('#file-input');
const DB_NAME = 'giai-dieu-library';
const DB_VERSION = 3;
const folderInput = document.querySelector('#folder-input');
const DOWNLOADS_FOLDER = '__pink_tune_downloads__';
const state = { tracks: [], sharedTracks: [], communityHashes: new Map(), downloads: [], downloadJobs: new Map(), playlists: [], selectedPlaylistId: null, selectedArtist: '', playHistory: [], profile: { displayName: '', avatarPath: '', avatarUrl: '' }, queue: [], queueIndex: -1, currentId: null, shuffle: false, repeat: 'off', db: null, installPrompt: null, toastTimer: null, playerCloseTimer: null, query: '', activeFolder: null, activeCommunityArtist: null, showAllCommunityArtists: false, supabase: null, user: null, accountReady: false, admin: false, canUpload: false, authMode: 'signin', googleAuthEnabled: null, communityLoading: false, authListenerInstalled: false };

const els = Object.fromEntries(['player-title','player-artist','player-like','player-cover','toggle-play','current-time','duration','seek-bar','volume-bar','shuffle-button','repeat-button','full-title','full-artist','full-like','full-cover','full-toggle-play','full-current-time','full-duration','full-seek','full-shuffle','full-repeat','now-playing-screen','recent-list','recent-history-list','recent-history-empty','artist-page-art','artist-page-title','artist-page-count','artist-page-play','artist-track-list','artist-track-empty','liked-preview','recommendation-list','library-list','liked-list','home-playlist-list','home-playlists-view-all','home-auth-card','home-email-login','settings-email-login','community-home-heading','community-home-artists','community-home-list','community-home-open-all','community-home-open-all-label','community-home-shuffle','community-home-count','library-community-summary','community-library-heading','community-artist-heading','community-artist-title','community-artist-grid','show-all-community-artists','community-library-list','community-library-shuffle','community-count','community-empty','community-back','community-view-total','community-view-shuffle','community-view-count','community-view-artist-heading','community-view-artist-title','community-view-artist-grid','community-view-show-all-artists','community-view-list','community-view-empty','community-view-empty-text','community-retry-button','folder-grid','folder-section-title','songs-section-title','show-all-folders','library-empty','liked-empty','home-empty','library-total','liked-total','liked-subtitle','library-count','liked-count','search-input','search-results','toast','install-button','queue-dialog','queue-list','queue-empty','admin-dialog','auth-dialog-eyebrow','auth-dialog-title','auth-dialog-description','auth-guest-panel','auth-tab-signin','auth-tab-signup','auth-signup-fields','auth-submit-button','google-login-button','profile-google-login','settings-google-login','admin-folder-link','admin-account-create','cloud-status','cloud-retry','admin-login-form','admin-upload-form','upload-submit','create-uploader-button','playlist-grid','playlist-detail','playlist-detail-heading','playlist-detail-count','playlist-detail-list','playlist-add-picker','liked-add-picker','liked-add-toggle','track-actions-dialog','track-actions-title','track-actions-subtitle','track-actions-main','track-remove-from-list','track-add-to-other','track-playlist-chooser','track-playlist-options','track-playlist-back','track-action-create-form','track-action-create-back','track-action-new-playlist-name','close-track-actions','delete-playlist-dialog','delete-playlist-name','delete-playlist-countdown','delete-playlist-status','delete-playlist-confirm','delete-playlist-cancel','create-playlist-dialog','create-playlist-form','profile-display-name','profile-avatar-file','profile-save-button','profile-edit-form'].map(id=>[id,document.getElementById(id)]));

function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,DB_VERSION);req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains('tracks'))db.createObjectStore('tracks',{keyPath:'id'});if(!db.objectStoreNames.contains('playlists'))db.createObjectStore('playlists',{keyPath:'id'});if(!db.objectStoreNames.contains('downloads'))db.createObjectStore('downloads',{keyPath:'id'});};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
function dbRequest(mode,callback,storeName='tracks'){return new Promise((resolve,reject)=>{const tx=state.db.transaction(storeName,mode);const store=tx.objectStore(storeName);let req;try{req=callback(store);}catch(e){reject(e);return;}tx.oncomplete=()=>resolve(req?.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}
const putTrack=t=>dbRequest('readwrite',s=>s.put(t));
const deleteTrack=id=>dbRequest('readwrite',s=>s.delete(id));
const getTracks=()=>dbRequest('readonly',s=>s.getAll());
const putPlaylist=playlist=>dbRequest('readwrite',s=>s.put(playlist),'playlists');
const getAllPlaylists=()=>dbRequest('readonly',s=>s.getAll(),'playlists');
const deletePlaylistRecord=playlistId=>dbRequest('readwrite',s=>s.delete(playlistId),'playlists');
const putDownload=track=>dbRequest('readwrite',s=>s.put(track),'downloads');
const getDownloads=()=>dbRequest('readonly',s=>s.getAll(),'downloads');
const deleteDownload=trackId=>dbRequest('readwrite',s=>s.delete(trackId),'downloads');

function id(){return crypto.randomUUID?.()??`${Date.now()}-${Math.random().toString(36).slice(2)}`;}
function formatTime(seconds){if(!Number.isFinite(seconds)||seconds<0)return '0:00';const m=Math.floor(seconds/60),s=Math.floor(seconds%60);return `${m}:${String(s).padStart(2,'0')}`;}
function escapeHTML(value=''){return String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function toast(message,duration=2500){els.toast.textContent=message;els.toast.classList.add('show');clearTimeout(state.toastTimer);if(duration>0)state.toastTimer=setTimeout(()=>els.toast.classList.remove('show'),duration);}
function artistFromFile(name){return name.includes(' - ')?name.split(' - ')[0].trim():'Từ thiết bị của bạn';}
function titleFromFile(name){const base=name.replace(/\.[^.]+$/,'');return base.includes(' - ')?base.split(' - ').slice(1).join(' - ').trim():base;}
function trackById(trackId){return state.downloads.find(t=>t.id===trackId)||state.tracks.find(t=>t.id===trackId)||state.sharedTracks.find(t=>t.id===trackId);}
function allTracks(){const ids=[...new Set([...state.sharedTracks,...state.tracks,...state.downloads].map(track=>track.id))];return ids.map(trackById).filter(Boolean);}
function isDownloaded(track){return !!track&&(!!track.blob||state.downloads.some(item=>item.id===track.id)||state.tracks.some(item=>item.id===track.id&&!!item.blob));}
async function fetchCoverBlob(url){if(!url)return null;try{const response=await fetch(url);if(!response.ok)return null;const blob=await response.blob();return blob.size&&blob.type.startsWith('image/')?blob:null;}catch{return null;}}
function prepareDownloadCovers(){for(const item of state.downloads){if(item.coverBlob)item.coverUrl=URL.createObjectURL(item.coverBlob);else if(String(item.coverUrl||'').startsWith('blob:'))item.coverUrl=item.remoteCoverUrl||'';}}
async function backfillDownloadCovers(){if(!navigator.onLine)return;let changed=false;for(const item of state.downloads){if(item.coverBlob)continue;const url=item.remoteCoverUrl||item.coverUrl;if(!/^https?:/.test(url||''))continue;const blob=await fetchCoverBlob(url);if(!blob)continue;item.remoteCoverUrl=url;item.coverBlob=blob;item.coverUrl=URL.createObjectURL(blob);try{await putDownload(item);changed=true;}catch{}}if(changed)render();}
async function downloadTrack(trackId,{silent=false}={}){
  if(isDownloaded(trackById(trackId)))return 'already';
  if(state.downloadJobs.has(trackId))return state.downloadJobs.get(trackId);
  const source=state.sharedTracks.find(track=>track.id===trackId);
  if(!source?.audioUrl)throw new Error('Bài hát này không có tệp tải xuống.');
  if(!silent)toast(`Đang tải “${source.title}”…`,60000);
  const job=(async()=>{
    try{
      const response=await fetch(source.audioUrl);
      if(!response.ok)throw new Error(`Máy chủ trả về lỗi ${response.status}.`);
      const blob=await response.blob();
      if(!blob.size)throw new Error('Tệp nhạc tải về đang trống.');
      const coverBlob=await fetchCoverBlob(source.coverUrl);
      const downloaded={...source,blob,coverBlob,remoteCoverUrl:source.coverUrl||'',coverUrl:coverBlob?URL.createObjectURL(coverBlob):source.coverUrl,isDownloaded:true,downloadedAt:Date.now()};
      await putDownload(downloaded);
      state.downloads.push(downloaded);
      render();
      if(!silent)toast(`Đã tải “${source.title}” để nghe ngoại tuyến.`);
      return 'downloaded';
    }catch(error){
      if(!silent)toast(`Không tải được bài hát: ${error.message||'lỗi kết nối hoặc thiếu dung lượng'}.`);
      throw error;
    }finally{state.downloadJobs.delete(trackId);}
  })();
  state.downloadJobs.set(trackId,job);
  return job;
}
async function downloadPlaylist(playlistId){
  const playlist=state.playlists.find(item=>item.id===playlistId);
  if(!playlist)return;
  const tracks=(playlist.trackIds||[]).map(trackById).filter(Boolean);
  const pending=tracks.filter(track=>track.isShared&&!isDownloaded(track));
  const skipped=tracks.length-pending.length;
  if(!pending.length){toast(tracks.length?'Danh sách này đã có thể nghe ngoại tuyến.':'Danh sách phát chưa có bài hát.');return;}
  let downloaded=0,failed=0;
  for(let index=0;index<pending.length;index++){
    const track=pending[index];
    toast(`Đang tải ${index+1}/${pending.length}: ${track.title}`,60000);
    try{if(await downloadTrack(track.id,{silent:true})==='downloaded')downloaded++;}
    catch{failed++;}
  }
  render();
  const summary=`Đã tải ${downloaded} bài${skipped?`, bỏ qua ${skipped} bài đã có sẵn`:''}${failed?`, ${failed} bài gặp lỗi`:''}.`;
  toast(summary,5000);
}
async function removeDownloadedTrack(trackId){
  const track=state.downloads.find(item=>item.id===trackId);
  if(!track)return;
  await deleteDownload(trackId);
  state.downloads=state.downloads.filter(item=>item.id!==trackId);
  render();
  toast(`Đã xóa “${track.title}” khỏi danh sách tải xuống.`);
}
function playlistCoverUrl(playlist){
  const tracks=(playlist?.trackIds||[]).map(trackById).filter(Boolean);
  return tracks.find(track=>track.coverUrl)?.coverUrl||'';
}
function openPlaylist(playlistId){
  state.selectedPlaylistId=playlistId;
  showView('playlists',{scroll:false});
  const detail=els['playlist-detail'];
  if(detail&&!detail.hidden){
    requestAnimationFrame(()=>detail.scrollIntoView({behavior:'smooth',block:'start'}));
  }else{
    window.scrollTo({top:0,behavior:'smooth'});
  }
}
function openCreatePlaylistDialog(){
  document.getElementById('new-playlist-name').value='';
  openDialog(els['create-playlist-dialog'],'create-playlist');
  setTimeout(()=>document.getElementById('new-playlist-name').focus(),0);
}
function playPlaylist(playlistId){
  if(playlistId==='for-you'){
    const tracks=recommendationTracks();
    state.selectedPlaylistId='for-you';
    renderPlaylists();
    if(tracks.length)playTrack(tracks[0].id,tracks);
    else toast('Chưa có bài hát để phát.');
    return;
  }
  const playlist=state.playlists.find(item=>item.id===playlistId);
  if(!playlist)return;
  const tracks=(playlist.trackIds||[]).map(trackById).filter(Boolean);
  state.selectedPlaylistId=playlistId;
  renderPlaylists();
  if(tracks.length)playTrack(tracks[0].id,tracks);
  else if((playlist.trackIds||[]).length&&state.communityLoading)toast('Đang tải bài hát trong danh sách, thử lại sau giây lát.');
  else toast('Danh sách phát chưa có bài hát.');
}
function shuffleTracks(items){
  const list=[...items];
  for(let i=list.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));
    [list[i],list[j]]=[list[j],list[i]];
  }
  if(list.length>1&&list[0].id===state.currentId){
    const swapIndex=1+Math.floor(Math.random()*(list.length-1));
    [list[0],list[swapIndex]]=[list[swapIndex],list[0]];
  }
  return list;
}
function normalizeArtistText(rawArtist){
  let str=String(rawArtist||'').normalize('NFC').trim();
  if(!str)return '';
  str=str.replace(/\s+\/\s+[\u3131-\uD79D\u4E00-\u9FFF,\s]+$/u,'');
  str=str.replace(/\s*\([^)]*(?:remix|prod\.|st:|ver\.|version|live|cover|edit|mix)[^)]*\)/gi,'');
  str=str.replace(/^[\u3131-\uD79D\s]+\(([A-Za-z0-9.\s-]+)\)$/,'$1');
  return str.trim();
}
function stripOuterQuotes(value){
  const s=String(value||'').trim();
  if((s.startsWith('"')&&s.endsWith('"'))||(s.startsWith("'")&&s.endsWith("'")))return s.slice(1,-1).trim();
  return s;
}
function primaryArtist(rawArtist){
  let str=normalizeArtistText(rawArtist);
  if(!str)return '';
  // Keep each track inside a single folder for its main artist or primary show/organization.
  str=str.replace(/\s*[\(\[]\s*(?:feat\.?|ft\.?|featuring|with)\s+[^\)\]]+[\)\]]/gi,'');
  str=str.replace(/\s+(?:feat\.?|ft\.?|featuring|with)\s+.*$/i,'');
  str=str.replace(/\s+[x×]\s+.*$/i,'');
  return stripOuterQuotes(str.split(/[,;]+/)[0]);
}
function extractArtists(rawArtist,rawTitle=''){
  let str=normalizeArtistText(rawArtist);
  if(!str)return [];
  str=str.replace(/\(\s*(?:feat\.?|ft\.?|featuring|with)\s+([^)]+)\)/gi,', $1');
  for(const match of String(rawTitle||'').matchAll(/\(\s*(?:feat\.?|ft\.?|featuring)\s+([^)]+)\)/gi)){
    str+=`, ${match[1]}`;
  }
  const parts=str
    .replace(/\s+(?:feat\.?|ft\.?|featuring|with)\s+/gi,',')
    .replace(/\s+[x×&]\s+/gi,',')
    .split(/[,;]+/)
    .map(stripOuterQuotes)
    .filter(Boolean);
  const seen=new Set();
  const out=[];
  for(const part of parts){
    const key=artistKey(part);
    if(!key||seen.has(key))continue;
    seen.add(key);
    out.push(part);
  }
  return out;
}
function communityArtistGroups(tracks=state.sharedTracks){
  const groups=new Map();
  for(const track of tracks){
    const name=primaryArtist(track.artist)||'Chưa rõ tác giả';
    const key=artistKey(name)||'__unknown__';
    if(!groups.has(key)){
      groups.set(key,{key,name,coverUrl:track.coverUrl||'',tracks:[],latestAt:track.addedAt||0});
    }
    const group=groups.get(key);
    group.tracks.push(track);
    if(!group.coverUrl&&track.coverUrl)group.coverUrl=track.coverUrl;
    if((track.addedAt||0)>group.latestAt)group.latestAt=track.addedAt||0;
  }
  return [...groups.values()].sort((a,b)=>b.tracks.length-a.tracks.length||b.latestAt-a.latestAt||a.name.localeCompare(b.name,'vi'));
}
function openCommunityArtistFolder(key){
  state.activeCommunityArtist=key||null;
  renderShared();
  showView('community');
}
function playCommunityRandom(sourceTracks){
  if(state.communityLoading){toast('Đang tải nhạc cộng đồng…');return;}
  const pool=Array.isArray(sourceTracks)&&sourceTracks.length?sourceTracks:state.sharedTracks;
  if(!pool.length){toast('Chưa có nhạc cộng đồng để phát.');return;}
  const shuffled=shuffleTracks(pool);
  state.shuffle=true;
  if(state.repeat==='one')state.repeat='off';
  playTrack(shuffled[0].id,shuffled);
  updatePlayer();
  toast(`Đang phát ngẫu nhiên ${shuffled.length} bài nhạc cộng đồng.`);
}
function recentlyPlayedTracks(){return state.playHistory.map(trackById).filter(Boolean);}
function artistKey(name){return String(name||'').normalize('NFC').trim().replace(/\s+/g,' ').toLocaleLowerCase('vi');}
function artistTracks(name=state.selectedArtist){
  const parsed=extractArtists(name);
  const targets=new Set((parsed.length?parsed:[name]).map(artistKey).filter(Boolean));
  if(!targets.size)return [];
  return allTracks().filter(track=>extractArtists(track.artist,track.title).some(artist=>targets.has(artistKey(artist))));
}
function likedTracks(){return allTracks().filter(t=>t.liked);}
function playlistOwnerId(){return state.user?.id||'guest';}
function historyStorageKey(){return `pink-tune-play-history:${playlistOwnerId()}`;}
function parseStoredArray(key){try{const value=JSON.parse(localStorage.getItem(key)||'[]');return Array.isArray(value)?value:[];}catch{return [];}}
function recommendationTracks(){const tracks=allTracks();if(!tracks.length)return [];const likes=likedTracks();const affinity=new Map();likes.forEach(t=>{const key=(t.artist||'').trim().toLocaleLowerCase('vi');if(key)affinity.set(key,(affinity.get(key)||0)+5);});state.playHistory.slice(0,24).forEach((trackId,index)=>{const t=trackById(trackId);const key=(t?.artist||'').trim().toLocaleLowerCase('vi');if(key)affinity.set(key,(affinity.get(key)||0)+Math.max(1,4-index*.12));});return tracks.map((track,index)=>({track,index,score:(affinity.get((track.artist||'').trim().toLocaleLowerCase('vi'))||0)+(track.liked?2:0)+(track.isShared?0.25:0)})).sort((a,b)=>b.score-a.score||(Date.parse(b.track.createdAt||'')||b.track.addedAt||0)-(Date.parse(a.track.createdAt||'')||a.track.addedAt||0)||a.index-b.index).map(item=>item.track);}
const HOANGNOTEE_PLAYLIST_74 = {
  id: 'pl-lam-ti-khong-ban-74',
  title: 'làm Tí không bạn!!?!!',
  ownerId: '2f30e195-f766-4565-bec5-6f620794673c',
  createdAt: 1792741358009,
  trackIds: [
    "a29a6c4a-3480-4c67-97e2-b25712f52fa7",
    "82f623b6-50d5-40f9-abd1-261d9f76a838",
    "c053d449-1d0d-40f0-b1e3-565e32751999",
    "5c06ed6a-dfda-4191-aeab-f7f11fa64ca6",
    "420eb9aa-8d65-4ef2-bfae-dbd685381823",
    "237d9b1c-c549-4709-b75f-663cece785c2",
    "b89456d9-d8c1-46d8-bacf-27e5dcf502dd",
    "1b094b41-8a5e-4308-862a-aa4882a1d6c1",
    "41364099-7af9-4842-9e8b-2c0d7cf5d626",
    "71f26e6c-a2e7-44d6-94c2-bc40c17d9f45",
    "36d789b3-bd63-406e-963b-2459c8bb882e",
    "b1bda337-0ad3-4cc3-bd36-e1ea471bb7b1",
    "89ed7aa3-a11f-478a-8c09-047ec1a2cc8c",
    "2b3bdee3-63a1-4d55-823e-7eb61f2c90d6",
    "360a42b9-db64-486e-b179-fcad1e597fc3",
    "f9aafcd3-7555-456c-8121-f71fdfe9276f",
    "9eb4682d-6930-4151-a29b-3516f765531d",
    "82eaea07-9967-4bc2-941a-ab1eae037c75",
    "dd351618-acf9-4558-9c09-595a8c59444d",
    "4577be1a-fc5d-44ea-afa8-a9e0b8673f84",
    "3dc18d6c-0123-48e4-8c13-ceab3f201d17",
    "f0870e42-99b6-44b0-8b90-20c234165221",
    "db4a4a5e-2584-4ae1-980f-251dd60df646",
    "286f490c-5795-4fb6-b532-668ed73d604d",
    "66893ef0-8f17-4452-9577-b3416875d661",
    "858702b8-79ae-403d-ad55-4ccf442eb6b1",
    "16faeab4-bfcd-4400-84ab-1f28a9a00c03",
    "248f0d48-7b03-43ff-9413-d67145b21f8d",
    "150aff63-6c0f-4dd4-81ab-7fa4c0db1666",
    "3f4f4aed-19fd-4bbd-85a1-c2bcdccacc06",
    "1b9ccb5c-dbf7-4d4d-a938-93224936179c",
    "43b21098-1c41-4c9e-9c32-1a64931e5c0e",
    "ed4cc03e-97c3-4178-928a-e5f6540e9eab",
    "7341bccf-17f8-49a5-8236-1a3c5dd80204",
    "4d61341e-7cad-4c7a-9ff3-505d3977d8d7",
    "0ac3711b-431d-4bbf-aa30-24c23ab8792d",
    "91938413-02f7-46c0-8e1f-c05d69ffe12b",
    "b6f7a0ef-13c9-451b-8121-78d75bf7a33f",
    "9362ef84-5dfb-424c-8cd7-b81f107c5ba1",
    "b671f984-e3ed-4168-a9b6-6d2799a56d26",
    "e74329f7-5c38-4d19-92d3-9df8625edf97",
    "99aa4d18-f32d-48fb-b8d7-38a0f6d66d56",
    "6137991e-d375-4b95-b039-80f05dc5e867",
    "2d7b86ba-b743-49c3-9ddf-559b3f21d4b1",
    "cb96ffce-f988-42b2-a81b-1635093d9317",
    "c4391059-3536-4e1a-bc90-8c57393945a6",
    "4da0a234-f70a-436a-8e86-65a3b9989469",
    "043486f4-cb01-4dc8-b748-32c1a1e45f5f",
    "45974130-b383-4730-81ee-c1ac422084a0",
    "7c3693c7-c4e8-4726-9aec-8da48d48ee72",
    "e42ba660-6234-4482-a77c-c0fa2cc98470",
    "555ea33e-65d8-4850-b5b0-31a800b64d5b",
    "e281eaa2-df30-4a05-bfa8-9cfe10af9dfb",
    "9db8ccb2-07dc-4661-8df9-288ff3efe61b",
    "bd2d2e3b-f756-4d53-96db-4726177ea179",
    "d95dee7b-845a-4fe7-9145-308a1bf45162",
    "55db0265-d327-435c-8c57-cafe9ff7740a",
    "8f2283d6-cc0d-49d9-8918-51e3d3b5ec70",
    "38af5ea2-0480-495b-b21b-2c5eb9df48b7",
    "63bc55f0-739b-477c-be99-26deb011839d",
    "e80371b9-a4ac-4b56-ac8a-fc2f08427b96",
    "872c5d03-ca5f-4080-94b4-a3494a6db667",
    "49d5838c-2105-405e-952a-3a81c5b8a199",
    "0f18aed1-d711-4a81-b1c1-02e1151f12da",
    "b0e408d8-ac08-4ce6-8dab-6d250420eb42",
    "f04e21f3-8aed-4866-b854-4553715c4fa0",
    "40d91ebe-1a47-471c-b330-e2fd042e4b98",
    "6b73d964-3ad0-4051-840d-982aa36c936d",
    "587331f9-cdb1-4b16-8006-bf7848f98d06",
    "29e0dccd-88ea-413c-85cb-b5672ea0688a",
    "c02a7088-235c-4e10-a0b2-ba6a858aa8e8",
    "7f067fc4-07cf-4774-8e09-fc36ee056199",
    "a1cd5407-bb72-46a1-8277-6237a5e6e704",
    "f1325132-2111-46c9-8d22-8abb052fc250"
  ]
};
async function syncPlaylistsToCloud(){if(!state.supabase||!state.user)return;const userPlaylists=state.playlists.filter(p=>p.ownerId===state.user.id);try{const metadata=state.user.user_metadata||{};const res=await state.supabase.auth.updateUser({data:{...metadata,playlists:userPlaylists}});if(res.data?.user)state.user=res.data.user;}catch(err){console.warn('Sync playlist to cloud failed:',err);}}
async function loadPlaylists(){const isHoangNotee=state.user?.email==='hoangnotee28072007@gmail.com'||state.user?.id==='2f30e195-f766-4565-bec5-6f620794673c';if(isHoangNotee){try{await putPlaylist(HOANGNOTEE_PLAYLIST_74);}catch{}}if(state.user?.user_metadata?.playlists&&Array.isArray(state.user.user_metadata.playlists)){for(const pl of state.user.user_metadata.playlists){try{await putPlaylist(pl);}catch{}}}const all=await getAllPlaylists();state.playlists=all.filter(playlist=>(playlist.ownerId||'guest')===playlistOwnerId());if(isHoangNotee&&!state.playlists.some(p=>p.id===HOANGNOTEE_PLAYLIST_74.id)){state.playlists.unshift(HOANGNOTEE_PLAYLIST_74);}const validSelection=state.selectedPlaylistId==='for-you'||state.playlists.some(p=>p.id===state.selectedPlaylistId);if(!validSelection){state.selectedPlaylistId=state.playlists.length>0?state.playlists[0].id:null;}renderPlaylists();}
function userMetadataName(user){const meta=user?.user_metadata||{};return String(meta.full_name||meta.name||meta.preferred_username||'').trim();}
function userMetadataAvatar(user){const meta=user?.user_metadata||{};const url=String(meta.avatar_url||meta.picture||'').trim();return /^https?:\/\//i.test(url)?url:'';}
function resolveMediaUrl(path){if(!path)return '';if(/^https?:\/\//i.test(path))return path;return state.supabase?state.supabase.storage.from(CLOUD_BUCKET).getPublicUrl(path).data.publicUrl:'';}
function renderProfile(){const user=state.user;const email=user?.email||'';const fallbackName=userMetadataName(user)||(email?email.split('@')[0]:'Người nghe Pink Tune');const name=state.profile.displayName||fallbackName;const avatarUrl=state.profile.avatarUrl||userMetadataAvatar(user);const initials=(name||'PT').trim().slice(0,2).toUpperCase();const role=state.admin?'Quản trị viên':user?'Thành viên':'Khách';const note=state.admin?'Bạn có quyền quản trị, đăng nhạc cộng đồng và mở công cụ quản trị.':user?'Tài khoản được mở miễn phí: bạn có thể đăng nhạc cộng đồng, đồng bộ danh sách phát và chỉnh sửa hồ sơ.':'Đăng nhập miễn phí bằng Google (Gmail) hoặc email để đăng nhạc cộng đồng và đồng bộ danh sách phát — không cần admin duyệt.';const button=document.getElementById('profile-button');const buttonInitials=document.getElementById('profile-button-initials');const buttonImage=document.getElementById('profile-button-image');buttonInitials.textContent=initials;buttonImage.hidden=!avatarUrl;if(avatarUrl)buttonImage.src=avatarUrl;button.setAttribute('aria-label',`Trang cá nhân, ${role}`);document.getElementById('profile-large-avatar-initials').textContent=initials;const largeImage=document.getElementById('profile-large-avatar-image');largeImage.hidden=!avatarUrl;if(avatarUrl)largeImage.src=avatarUrl;document.getElementById('profile-name').textContent=state.admin?'Quản trị viên':name;document.getElementById('profile-email').textContent=email||(state.accountReady?'Chưa đăng nhập':'Đang kiểm tra tài khoản…');document.getElementById('profile-role').textContent=role;document.getElementById('profile-permission-note').textContent=note;document.getElementById('profile-local-count').textContent=state.tracks.length;document.getElementById('profile-liked-count').textContent=likedTracks().length;if(els['home-auth-card'])els['home-auth-card'].hidden=!state.accountReady||!!user;if(els['profile-google-login'])els['profile-google-login'].hidden=!!user;const loginButton=document.getElementById('profile-login');loginButton.hidden=!!user;loginButton.disabled=false;loginButton.textContent=state.supabase?'Đăng nhập / Đăng ký bằng Email':state.accountReady?'Thử kết nối đăng nhập':'Đang kết nối đăng nhập…';document.getElementById('profile-upload').hidden=!user;document.getElementById('profile-signout').hidden=!user;document.getElementById('profile-admin-tools').hidden=!state.admin;document.getElementById('profile-edit-form').hidden=!user;document.getElementById('settings-login-note').hidden=!!user;if(user&&els['profile-display-name'])els['profile-display-name'].value=state.profile.displayName||fallbackName;}

async function importFiles(files){const audioFiles=[...files].filter(f=>f.type.startsWith('audio/')||/\.(mp3|m4a|aac|wav|ogg|opus|flac)$/i.test(f.name));if(!audioFiles.length){toast('Không tìm thấy tệp âm thanh phù hợp.');return;}let added=0;for(const file of audioFiles){const relativePath=file.webkitRelativePath||'';const folder=relativePath?relativePath.split('/')[0]:'Nhạc của tôi';const track={id:id(),name:file.name,title:titleFromFile(file.name),artist:artistFromFile(file.name),folder,size:file.size,type:file.type,addedAt:Date.now()+added,liked:false,blob:file};try{await putTrack(track);state.tracks.push(track);added++;}catch{toast('Không đủ dung lượng để lưu thêm nhạc.');break;}}fileInput.value='';folderInput.value='';render();toast(`Đã thêm ${added} bài hát vào thư viện.`);if(added&&state.tracks.length===added)playTrack(state.tracks[0].id);}

const PLAYBACK_KEY='pink-tune-playback';
function savePlayback(){if(!state.currentId)return;try{localStorage.setItem(PLAYBACK_KEY,JSON.stringify({currentId:state.currentId,queue:state.pendingQueue||state.queue,position:audio.readyState>0&&Number.isFinite(audio.currentTime)?audio.currentTime:(state.savedPosition||0),shuffle:state.shuffle,repeat:state.repeat}));}catch{}}
function restorePlayback(){if(state.currentId)return;let saved;try{saved=JSON.parse(localStorage.getItem(PLAYBACK_KEY)||'null');}catch{return;}if(!saved?.currentId)return;const t=trackById(saved.currentId);if(!t)return;const ids=Array.isArray(saved.queue)?saved.queue:[];const resolvable=ids.filter(trackById);state.queue=resolvable.length?resolvable:[t.id];if(resolvable.length<ids.length)state.pendingQueue=ids;state.queueIndex=state.queue.indexOf(t.id);state.currentId=t.id;state.shuffle=!!saved.shuffle;state.repeat=['off','all','one'].includes(saved.repeat)?saved.repeat:'off';if(state.objectUrl){URL.revokeObjectURL(state.objectUrl);state.objectUrl=null;}if(t.blob){state.objectUrl=URL.createObjectURL(t.blob);audio.src=state.objectUrl;}else audio.src=t.audioUrl;const position=Number(saved.position)||0;state.savedPosition=position;if(position>1)audio.addEventListener('loadedmetadata',()=>{if(Number.isFinite(audio.duration)&&position<audio.duration-1)audio.currentTime=position;},{once:true});audio.load();updatePlayer();}
function mergePendingQueue(){if(!state.pendingQueue)return;const q=state.pendingQueue.filter(trackById);state.pendingQueue=null;if(q.length&&q.includes(state.currentId)){state.queue=q;state.queueIndex=q.indexOf(state.currentId);}}
function currentCollection(){return state.queue.length?state.queue:state.tracks;}
function playTrack(trackId,collection){const t=trackById(trackId);if(!t)return;if(collection)state.queue=collection.map(x=>typeof x==='string'?x:x.id);else if(!state.queue.includes(trackId))state.queue=allTracks().map(x=>x.id);state.pendingQueue=null;state.savedPosition=0;state.queueIndex=state.queue.indexOf(trackId);state.currentId=trackId;savePlayback();state.playHistory=[trackId,...state.playHistory.filter(x=>x!==trackId)].slice(0,60);localStorage.setItem(historyStorageKey(),JSON.stringify(state.playHistory));if(state.objectUrl){URL.revokeObjectURL(state.objectUrl);state.objectUrl=null;}if(t.blob){state.objectUrl=URL.createObjectURL(t.blob);audio.src=state.objectUrl;}else audio.src=t.audioUrl;audio.load();audio.play().then(()=>{updatePlayer();render();}).catch(()=>{updatePlayer();render();toast('Chạm nút phát để bắt đầu nghe.');});}
function togglePlay(){if(!state.currentId){const first=allTracks()[0];if(first)playTrack(first.id);else{openPicker();toast('Thêm nhạc từ điện thoại để bắt đầu.');}return;}if(audio.paused)audio.play().catch(()=>toast('Không thể phát tệp này trên trình duyệt.'));else audio.pause();updatePlayer();}
function nextTrack(){const list=state.queue.length?state.queue:allTracks();if(!list.length)return;if(state.repeat==='one'){audio.currentTime=0;audio.play().catch(()=>{});return;}let next;if(state.shuffle&&list.length>1){do{next=Math.floor(Math.random()*list.length);}while(next===state.queueIndex);}else{if(state.repeat==='off'&&state.queueIndex===list.length-1){audio.pause();audio.currentTime=0;updatePlayer();return;}next=(state.queueIndex+1)%list.length;}state.queueIndex=next;playTrack(list[next]);}
function previousTrack(){if(audio.currentTime>3){audio.currentTime=0;return;}const list=state.queue.length?state.queue:allTracks();if(!list.length)return;state.queueIndex=(state.queueIndex-1+list.length)%list.length;playTrack(list[state.queueIndex]);}
function toggleShuffle(){state.shuffle=!state.shuffle;updatePlayer();toast(state.shuffle?'Đã bật phát ngẫu nhiên':'Đã tắt phát ngẫu nhiên');}
function cycleRepeat(){state.repeat=state.repeat==='off'?'all':state.repeat==='all'?'one':'off';updatePlayer();toast(state.repeat==='off'?'Lặp lại đã tắt':state.repeat==='one'?'Đang lặp lại một bài':'Đang lặp lại hàng đợi');}
function updateMediaPosition(){if(!('mediaSession'in navigator)||!Number.isFinite(audio.duration)||audio.duration<=0||typeof navigator.mediaSession.setPositionState!=='function')return;try{navigator.mediaSession.setPositionState({duration:audio.duration,playbackRate:audio.playbackRate||1,position:Math.min(audio.currentTime,audio.duration)});}catch{}}
function updatePlayer(){const t=trackById(state.currentId);const title=t?.title||'Chưa phát nhạc';const artist=t?.artist||'Thêm nhạc từ thiết bị để bắt đầu';const like=t?.liked?'♥':'♡';const playing=!audio.paused;els['toggle-play'].textContent=playing?'Ⅱ':'▶';els['toggle-play'].setAttribute('aria-label',playing?'Tạm dừng':'Phát nhạc');els['full-toggle-play'].textContent=playing?'Ⅱ':'▶';els['full-toggle-play'].setAttribute('aria-label',playing?'Tạm dừng':'Phát nhạc');document.querySelector('.player-bar')?.classList.toggle('is-playing',playing);els['now-playing-screen'].classList.toggle('is-playing',playing);els['player-title'].textContent=title;els['player-artist'].textContent=artist;els['full-title'].textContent=title;els['full-artist'].textContent=artist;els['player-like'].textContent=like;els['full-like'].textContent=like;els['player-like'].classList.toggle('liked',!!t?.liked);updateFullDownloadButton(t);els['full-like'].classList.toggle('liked',!!t?.liked);document.title=t?`${t.title} — Pink Tune`:'Pink Tune — Your music';renderPlayerArtwork(t);if('mediaSession'in navigator){const session=navigator.mediaSession;if(t&&'MediaMetadata'in window)session.metadata=new MediaMetadata({title:t.title,artist:t.artist,album:'Pink Tune',artwork:t.coverUrl?[{src:t.coverUrl,sizes:'512x512'}]:[]});else if(!t)session.metadata=null;session.playbackState=t?(playing?'playing':'paused'):'none';}els['shuffle-button']?.classList.toggle('active',state.shuffle);els['full-shuffle']?.classList.toggle('active',state.shuffle);els['shuffle-button']?.setAttribute('aria-pressed',String(state.shuffle));els['full-shuffle']?.setAttribute('aria-pressed',String(state.shuffle));els['shuffle-button']?.setAttribute('aria-label',state.shuffle?'Tắt phát ngẫu nhiên':'Bật phát ngẫu nhiên');els['full-shuffle']?.setAttribute('aria-label',state.shuffle?'Tắt phát ngẫu nhiên':'Bật phát ngẫu nhiên');const communityShuffling=state.shuffle&&!!t?.isShared;els['community-home-shuffle']?.classList.toggle('is-active',communityShuffling);els['community-library-shuffle']?.classList.toggle('is-active',communityShuffling);els['community-view-shuffle']?.classList.toggle('is-active',communityShuffling);els['repeat-button']?.classList.toggle('active',state.repeat!=='off');els['full-repeat']?.classList.toggle('active',state.repeat!=='off');els['repeat-button']?.setAttribute('aria-pressed',String(state.repeat!=='off'));els['full-repeat']?.setAttribute('aria-pressed',String(state.repeat!=='off'));const repeatLabel=state.repeat==='off'?'Bật lặp lại':state.repeat==='one'?'Đang lặp một bài':'Đang lặp hàng đợi';els['repeat-button']?.setAttribute('aria-label',repeatLabel);els['full-repeat']?.setAttribute('aria-label',repeatLabel);els['repeat-button'].textContent=state.repeat==='one'?'↻₁':'↻';els['full-repeat'].textContent=state.repeat==='one'?'↻₁':'↻';if(t){els['player-cover'].setAttribute('data-track',t.id);els['full-cover'].setAttribute('data-track',t.id);}window.PinkTuneHooks?.setTrack(t);}
function updateFullDownloadButton(t){for(const buttonId of ['full-download','player-download']){const button=document.getElementById(buttonId);if(!button)continue;const show=!!t?.isShared;button.hidden=!show;if(!show)continue;const done=isDownloaded(t);const busy=state.downloadJobs.has(t.id);button.disabled=done||busy;button.classList.toggle('is-done',done);button.textContent=done?'✓':busy?'…':'↓';button.setAttribute('aria-label',done?'Đã tải xuống để nghe ngoại tuyến':busy?'Đang tải xuống':'Tải xuống để nghe ngoại tuyến');button.title=done?'Đã tải xuống':'Tải xuống';}}
function renderPlayerArtwork(track){for(const [imageId,url] of [['player-cover-image',track?.coverUrl],['full-cover-image',track?.coverUrl]]){const image=document.getElementById(imageId);if(!image)continue;image.hidden=!url;if(url)image.src=url;}els['full-cover'].classList.toggle('has-image',!!track?.coverUrl);}

function trackRow(t,index,options={}){
  const playing=state.currentId===t.id;
  const source=options.album??(t.isShared?'Pink Tune':'Tệp trên thiết bị');
  const canRemoveInMenu=options.collectionActions&&options.collectionActions.type!=='add';
  const removeButton=canRemoveInMenu?'':options.downloadList?`<button class="icon-action" data-download-remove="${escapeHTML(t.id)}" aria-label="Xóa khỏi danh sách tải xuống">×</button>`:options.playlistId?`<button class="icon-action" data-playlist-remove="${escapeHTML(options.playlistId)}" data-track-id="${escapeHTML(t.id)}" aria-label="Xóa khỏi danh sách phát">−</button>`:t.isShared?'':`<button class="icon-action" data-remove="${escapeHTML(t.id)}" aria-label="Xóa khỏi thư viện">×</button>`;
  const indicator=playing&&!audio.paused?'<span class="equalizer" aria-label="Đang phát"><i></i><i></i><i></i></span>':String(index+1).padStart(2,'0');
  const cover=t.coverUrl?`<img src="${escapeHTML(t.coverUrl)}" alt="" loading="lazy">`:'♫';
  const owner=t.isShared&&t.uploaderName?`<span class="track-owner">${t.uploaderAvatarUrl?`<img src="${escapeHTML(t.uploaderAvatarUrl)}" alt="" loading="lazy">`:''}<span>Đăng bởi ${escapeHTML(t.uploaderName)}</span></span>`:'';
  const downloadButton=t.isShared&&!options.downloadList?(isDownloaded(t)?`<button class="icon-action downloaded-action" type="button" aria-label="Đã tải xuống để nghe ngoại tuyến" title="Đã tải xuống" disabled>✓</button>`:`<button class="icon-action" type="button" data-download="${escapeHTML(t.id)}" aria-label="Tải xuống để nghe ngoại tuyến" title="Tải xuống">↓</button>`):'';
  const actionData=options.collectionActions?' data-long-press-actions="true"':'';
  const actionsButton=options.collectionActions?`<button class="icon-action track-more-action" type="button" data-track-actions="${escapeHTML(t.id)}" aria-label="Tùy chọn ${escapeHTML(t.title)}" title="Tùy chọn bài hát">⋮</button>`:'';
  return `<div class="track-row${playing?' playing':''}" data-track-row="${escapeHTML(t.id)}"${actionData}><span class="track-number">${indicator}</span><span class="track-cover">${cover}</span><span class="track-title"><b>${escapeHTML(t.title)}</b><button class="artist-link" type="button" data-artist="${escapeHTML(t.artist)}" aria-label="Mở trang nghệ sĩ ${escapeHTML(t.artist)}">${escapeHTML(t.artist)}</button>${owner}</span><span class="track-album">${escapeHTML(source)}</span><span class="track-duration">${escapeHTML(t.duration||'—:—')}</span><span class="row-actions"><button class="icon-action${t.liked?' liked':''}" data-like="${escapeHTML(t.id)}" aria-label="${t.liked?'Bỏ thích':'Thích'}">${t.liked?'♥':'♡'}</button>${downloadButton}${removeButton}${actionsButton}</span></div>`;
}
function renderList(node,items,options={}){
  node.innerHTML=items.map((t,i)=>trackRow(t,i,options)).join('');
  node.querySelectorAll('[data-track-row]').forEach(row=>{
    let holdTimer=null,suppressClick=false,suppressTimer=null,startX=0,startY=0;
    const clearHold=()=>{clearTimeout(holdTimer);holdTimer=null;};
    row.addEventListener('pointerdown',event=>{if(!options.collectionActions||event.target.closest('button,a,input')||(event.pointerType==='mouse'&&event.button!==0))return;startX=event.clientX;startY=event.clientY;clearHold();holdTimer=setTimeout(()=>{suppressClick=true;suppressTimer=setTimeout(()=>{suppressClick=false;},900);openTrackActions(row.dataset.trackRow,options.collectionActions);},560);});
    row.addEventListener('pointermove',event=>{if(Math.abs(event.clientX-startX)>12||Math.abs(event.clientY-startY)>12)clearHold();});
    row.addEventListener('pointerup',clearHold);row.addEventListener('pointercancel',clearHold);
    row.addEventListener('contextmenu',event=>{if(!options.collectionActions)return;event.preventDefault();openTrackActions(row.dataset.trackRow,options.collectionActions);});
    row.addEventListener('click',event=>{if(suppressClick){suppressClick=false;clearTimeout(suppressTimer);event.preventDefault();event.stopPropagation();return;}if(event.target.closest('button'))return;playTrack(row.dataset.trackRow,options.queue||items);});
  });
  node.querySelectorAll('[data-track-actions]').forEach(button=>button.addEventListener('click',event=>{event.stopPropagation();openTrackActions(button.dataset.trackActions,options.collectionActions);}));
  node.querySelectorAll('[data-artist]').forEach(button=>button.addEventListener('click',event=>{event.stopPropagation();openArtistPage(button.dataset.artist);}));
  node.querySelectorAll('[data-like]').forEach(btn=>btn.addEventListener('click',e=>{e.stopPropagation();toggleLike(btn.dataset.like);}));
  node.querySelectorAll('[data-download]').forEach(btn=>btn.addEventListener('click',e=>{e.stopPropagation();downloadTrack(btn.dataset.download).catch(()=>{});}));
  node.querySelectorAll('[data-download-remove]').forEach(btn=>btn.addEventListener('click',e=>{e.stopPropagation();removeDownloadedTrack(btn.dataset.downloadRemove);}));
  node.querySelectorAll('[data-remove]').forEach(btn=>btn.addEventListener('click',e=>{e.stopPropagation();removeTrack(btn.dataset.remove);}));
  node.querySelectorAll('[data-playlist-remove]').forEach(btn=>btn.addEventListener('click',e=>{e.stopPropagation();removeFromPlaylist(btn.dataset.playlistRemove,btn.dataset.trackId);}));
}
function renderRecentHistory(){const tracks=recentlyPlayedTracks();renderList(els['recent-history-list'],tracks,{collectionActions:{type:'add'}});els['recent-history-list'].hidden=!tracks.length;els['recent-history-empty'].hidden=!!tracks.length;}
function renderArtistPage(){const tracks=artistTracks();const selected=state.selectedArtist||'Nghệ sĩ';els['artist-page-title'].textContent=selected;els['artist-page-count'].textContent=`${tracks.length} bài hát`;const artwork=tracks.find(track=>track.coverUrl)?.coverUrl;els['artist-page-art'].innerHTML=artwork?`<img src="${escapeHTML(artwork)}" alt="Ảnh nghệ sĩ ${escapeHTML(selected)}">`:'♫';els['artist-page-art'].classList.toggle('has-image',!!artwork);els['artist-page-play'].disabled=!tracks.length;renderList(els['artist-track-list'],tracks,{collectionActions:{type:'add'}});els['artist-track-list'].hidden=!tracks.length;els['artist-track-empty'].hidden=!!tracks.length;}
function openArtistPage(name){state.selectedArtist=String(name||'').trim();renderArtistPage();showView('artist');}
function render(){const liked=likedTracks();const recents=recentlyPlayedTracks();const folders=[...new Set(state.tracks.map(t=>t.folder||'Nhạc của tôi'))].sort((a,b)=>a.localeCompare(b,'vi'));const downloadsFolder=state.activeFolder===DOWNLOADS_FOLDER;const offlineTracks=[...state.tracks,...state.downloads.filter(download=>!state.tracks.some(track=>track.id===download.id))];const visibleTracks=downloadsFolder?state.downloads:state.activeFolder?state.tracks.filter(t=>(t.folder||'Nhạc của tôi')===state.activeFolder):offlineTracks;if(recents.length)renderList(els['recent-list'],recents.slice(0,6));else els['recent-list'].innerHTML='<div class="empty-state compact home-recent-empty"><p>Bài bạn phát sẽ xuất hiện tại đây.</p></div>';renderList(els['liked-preview'],liked.slice(0,4));renderList(els['library-list'],visibleTracks,downloadsFolder?{downloadList:true,collectionActions:{type:'add'}}:{collectionActions:{type:'add'}});renderList(els['liked-list'],liked,{collectionActions:{type:'liked'}});renderList(els['recommendation-list'],recommendationTracks().slice(0,4));renderRecentHistory();renderArtistPage();els['recommendation-list'].hidden=!allTracks().length;document.querySelector('.recommendation-heading').hidden=!allTracks().length;const noTracks=!allTracks().length;els['home-empty'].hidden=!noTracks;els['recent-list'].hidden=false;els['library-empty'].hidden=!!visibleTracks.length;els['library-list'].hidden=!visibleTracks.length;els['liked-empty'].hidden=!!liked.length;els['liked-list'].hidden=!liked.length;document.getElementById('liked-preview').hidden=!liked.length;document.querySelector('.liked-heading').hidden=!liked.length;const downloadedCard=`<button class="folder-card download-folder-card${downloadsFolder?' selected':''}" data-folder="${DOWNLOADS_FOLDER}"><span class="folder-card-icon">↓</span><span class="folder-card-copy"><b>Đã tải xuống</b><small>${state.downloads.length} bài hát</small></span><span class="folder-arrow">›</span></button>`;els['folder-grid'].innerHTML=[downloadedCard,...folders.map(folder=>{const count=state.tracks.filter(t=>(t.folder||'Nhạc của tôi')===folder).length;return `<button class="folder-card${state.activeFolder===folder?' selected':''}" data-folder="${escapeHTML(folder)}"><span class="folder-card-icon">♫</span><span class="folder-card-copy"><b>${escapeHTML(folder)}</b><small>${count} bài hát</small></span><span class="folder-arrow">›</span></button>`;})].join('');els['folder-grid'].hidden=!!state.activeFolder;els['folder-section-title'].textContent=downloadsFolder?'Đã tải xuống':state.activeFolder||'Thư mục nhạc';els['songs-section-title'].textContent=downloadsFolder?'Bài hát tải xuống':state.activeFolder?'Bài hát trong thư mục':'Tất cả bài hát';els['show-all-folders'].hidden=!state.activeFolder;els['library-total'].textContent=`${downloadsFolder?state.downloads.length:state.activeFolder?visibleTracks.length:offlineTracks.length} bài hát`;els['library-count'].textContent=state.tracks.length?`${state.tracks.length} bài hát`:'Chưa có bài hát';if(downloadsFolder&&!state.downloads.length){document.querySelector('#library-empty h3').textContent='Chưa có bài hát tải xuống';document.querySelector('#library-empty p').textContent='Tải bài hát trong thư viện cộng đồng hoặc tải cả danh sách phát để nghe ngoại tuyến.';document.getElementById('library-empty-import').hidden=true;}else{document.querySelector('#library-empty h3').textContent='Thư viện đang trống';document.querySelector('#library-empty p').textContent='Chọn nhạc trong điện thoại. Tệp được lưu trên thiết bị này để nghe ngoại tuyến.';document.getElementById('library-empty-import').hidden=false;}els['liked-total'].textContent=`${liked.length} bài hát`;els['liked-subtitle'].textContent=`${liked.length} bài hát`;els['liked-count'].textContent=`${liked.length} bài hát`;document.querySelectorAll('[data-folder]').forEach(button=>button.addEventListener('click',()=>{state.activeFolder=button.dataset.folder;render();}));updatePlayer();renderShared();renderSearch();renderQueue();renderPlaylists();}
function renderCommunityCollectionPanel(panel,{tracks,groups,activeGroup,visibleTracks,loading}){
  if(!panel.listEl)return;
  if(panel.shuffleBtn)panel.shuffleBtn.disabled=loading||!tracks.length;
  if(loading){
    if(panel.headingEl)panel.headingEl.hidden=false;
    if(panel.artistHeadingEl)panel.artistHeadingEl.hidden=true;
    if(panel.artistGridEl)panel.artistGridEl.hidden=true;
    panel.listEl.hidden=false;
    if(panel.emptyEl)panel.emptyEl.hidden=true;
    if(panel.countEl)panel.countEl.textContent='Đang tải…';
    if(panel.totalEl)panel.totalEl.textContent='Đang tải…';
    panel.listEl.innerHTML=Array.from({length:4},()=>'<div class="track-skeleton" aria-hidden="true"><span></span><i><b></b><b></b></i></div>').join('');
    return;
  }
  if(panel.headingEl)panel.headingEl.hidden=!tracks.length;
  if(panel.artistHeadingEl&&panel.artistGridEl){
    panel.artistHeadingEl.hidden=!groups.length;
    if(activeGroup){
      panel.artistTitleEl.textContent=`Thư mục: ${activeGroup.name}`;
      panel.artistGridEl.hidden=true;
      if(panel.showAllBtn){panel.showAllBtn.hidden=false;panel.showAllBtn.textContent='← Tất cả tác giả';}
    }else{
      panel.artistTitleEl.textContent='Thư mục tác giả';
      panel.artistGridEl.hidden=!groups.length;
      const limit=6;
      const shown=state.showAllCommunityArtists?groups:groups.slice(0,limit);
      panel.artistGridEl.innerHTML=shown.map(group=>`<button class="folder-card community-artist-card" type="button" data-community-artist="${escapeHTML(group.key)}"><span class="folder-card-icon community-artist-icon">${group.coverUrl?`<img src="${escapeHTML(group.coverUrl)}" alt="" loading="lazy">`:'♫'}</span><span class="folder-card-copy"><b>${escapeHTML(group.name)}</b><small>${group.tracks.length} bài hát</small></span><span class="folder-arrow">›</span></button>`).join('');
      panel.artistGridEl.querySelectorAll('[data-community-artist]').forEach(btn=>btn.addEventListener('click',()=>{state.activeCommunityArtist=btn.dataset.communityArtist;renderShared();}));
      if(panel.showAllBtn){
        panel.showAllBtn.hidden=groups.length<=limit;
        panel.showAllBtn.textContent=state.showAllCommunityArtists?'Thu gọn':`Xem tất cả (${groups.length})`;
      }
    }
  }
  panel.listEl.hidden=!visibleTracks.length;
  if(panel.emptyEl)panel.emptyEl.hidden=panel.alwaysShowEmptyWhenZero?!!tracks.length:(!state.supabase||!!tracks.length);
  if(panel.countEl)panel.countEl.textContent=panel.compactCount?(visibleTracks.length?`· ${visibleTracks.length} bài`:''):`${visibleTracks.length} bài hát`;
  if(panel.totalEl)panel.totalEl.textContent=`${visibleTracks.length} bài hát`;
  renderList(panel.listEl,visibleTracks,{collectionActions:{type:'add'}});
}
function renderShared(){
  const tracks=state.sharedTracks;
  const likedIds=new Set(parseStoredArray('pink-tune-liked-shared'));
  tracks.forEach(t=>t.liked=likedIds.has(t.id));
  state.downloads.forEach(t=>t.liked=likedIds.has(t.id));
  const loading=state.communityLoading||(!state.accountReady&&!tracks.length);
  const groups=loading?[]:communityArtistGroups(tracks);
  const activeGroup=!loading&&state.activeCommunityArtist?groups.find(g=>g.key===state.activeCommunityArtist)||null:null;
  if(!loading&&state.activeCommunityArtist&&!activeGroup)state.activeCommunityArtist=null;
  const visibleTracks=activeGroup?activeGroup.tracks:tracks;
  if(els['community-home-shuffle'])els['community-home-shuffle'].disabled=loading||!tracks.length;
  if(loading){
    els['community-home-heading'].hidden=false;
    if(els['community-home-artists'])els['community-home-artists'].hidden=true;
    els['community-home-list'].hidden=false;
    if(els['community-home-open-all'])els['community-home-open-all'].hidden=true;
    if(els['community-home-count'])els['community-home-count'].textContent='Đang tải…';
    if(els['library-community-summary'])els['library-community-summary'].textContent='Đang tải bài hát cộng đồng…';
    els['community-home-list'].innerHTML=Array.from({length:4},()=>'<div class="track-skeleton" aria-hidden="true"><span></span><i><b></b><b></b></i></div>').join('');
  }else{
    els['community-home-heading'].hidden=!tracks.length;
    if(els['community-home-artists']){
      els['community-home-artists'].hidden=!groups.length;
      els['community-home-artists'].innerHTML=groups.slice(0,10).map(group=>`<button class="community-artist-chip" type="button" data-community-artist="${escapeHTML(group.key)}"><span class="community-artist-chip-art">${group.coverUrl?`<img src="${escapeHTML(group.coverUrl)}" alt="" loading="lazy">`:'♫'}</span><span class="community-artist-chip-name">${escapeHTML(group.name)}</span><small>${group.tracks.length}</small></button>`).join('');
      els['community-home-artists'].querySelectorAll('[data-community-artist]').forEach(btn=>btn.addEventListener('click',()=>openCommunityArtistFolder(btn.dataset.communityArtist)));
    }
    els['community-home-list'].hidden=!tracks.length;
    if(els['community-home-open-all']){
      els['community-home-open-all'].hidden=tracks.length<=4;
      if(els['community-home-open-all-label'])els['community-home-open-all-label'].textContent=`Mở toàn bộ ${tracks.length} bài nhạc cộng đồng`;
    }
    if(els['community-home-count'])els['community-home-count'].textContent=tracks.length?`· ${tracks.length} bài`:'';
    if(els['library-community-summary'])els['library-community-summary'].textContent=tracks.length?`${tracks.length} bài hát được chia sẻ trên Pink Tune.`:'Nghe tất cả bài hát được chia sẻ trên Pink Tune.';
    if(els['community-view-empty-text'])els['community-view-empty-text'].textContent=!navigator.onLine?'Bạn đang ngoại tuyến. Hãy kết nối mạng để nghe hoặc tải thêm nhạc cộng đồng.':!state.supabase?'Chưa kết nối được máy chủ nhạc cộng đồng. Kiểm tra mạng rồi thử lại.':'Nhạc cộng đồng sẽ xuất hiện sau khi quản trị viên đăng bài hát.';
    if(els['community-retry-button'])els['community-retry-button'].hidden=!!tracks.length;
    renderList(els['community-home-list'],tracks.slice(0,4),{queue:tracks,collectionActions:{type:'add'}});
  }
  const sharedState={tracks,groups,activeGroup,visibleTracks,loading};
  renderCommunityCollectionPanel({
    headingEl:els['community-library-heading'],
    artistHeadingEl:els['community-artist-heading'],
    artistTitleEl:els['community-artist-title'],
    artistGridEl:els['community-artist-grid'],
    showAllBtn:els['show-all-community-artists'],
    listEl:els['community-library-list'],
    countEl:els['community-count'],
    shuffleBtn:els['community-library-shuffle'],
    emptyEl:els['community-empty']
  },sharedState);
  renderCommunityCollectionPanel({
    artistHeadingEl:els['community-view-artist-heading'],
    artistTitleEl:els['community-view-artist-title'],
    artistGridEl:els['community-view-artist-grid'],
    showAllBtn:els['community-view-show-all-artists'],
    listEl:els['community-view-list'],
    countEl:els['community-view-count'],
    totalEl:els['community-view-total'],
    compactCount:true,
    shuffleBtn:els['community-view-shuffle'],
    emptyEl:els['community-view-empty'],
    alwaysShowEmptyWhenZero:true
  },sharedState);
}
function animateLike(trackId){const targets=[...document.querySelectorAll('[data-like]')].filter(button=>button.dataset.like===trackId);if(state.currentId===trackId)targets.push(els['player-like'],els['full-like']);targets.forEach(target=>{target.classList.remove('is-pop');void target.offsetWidth;target.classList.add('is-pop');setTimeout(()=>target.classList.remove('is-pop'),360);});}
async function toggleLike(trackId){const t=trackById(trackId);if(!t)return;t.liked=!t.liked;if(t.isShared){const ids=new Set(parseStoredArray('pink-tune-liked-shared'));t.liked?ids.add(t.id):ids.delete(t.id);localStorage.setItem('pink-tune-liked-shared',JSON.stringify([...ids]));if(state.downloads.some(item=>item.id===t.id))await putDownload(t);}else await putTrack(t);render();animateLike(trackId);}
async function removeTrack(trackId){const t=trackById(trackId);if(!t)return;await deleteTrack(trackId);state.tracks=state.tracks.filter(x=>x.id!==trackId);state.queue=state.queue.filter(x=>x!==trackId);if(state.currentId===trackId){audio.pause();audio.removeAttribute('src');state.currentId=null;}render();toast('Đã xóa bài hát khỏi thư viện.');}
function renderSearch(){const query=state.query.trim().toLocaleLowerCase('vi');if(!query){els['search-results'].innerHTML='<div class="empty-state compact"><div class="empty-icon">⌕</div><h3>Tìm bài hát</h3><p>Kết quả sẽ xuất hiện khi bạn nhập từ khóa.</p></div>';return;}const results=allTracks().filter(t=>`${t.title} ${t.artist}`.toLocaleLowerCase('vi').includes(query));if(!results.length){els['search-results'].innerHTML='<div class="empty-state compact"><h3>Không tìm thấy bài hát</h3><p>Thử tìm bằng tên bài hát hoặc nghệ sĩ khác.</p></div>';return;}const box=document.createElement('div');box.className='track-list full-list';els['search-results'].replaceChildren(box);renderList(box,results,{collectionActions:{type:'add'}});}
function renderQueue(){const list=state.queue.length?state.queue:allTracks();renderList(els['queue-list'],list.map(trackById).filter(Boolean));els['queue-empty'].hidden=!!list.length;}
async function createPlaylist(title,{trackId=null,navigate=true}={}){const playlist={id:id(),title:title.trim(),ownerId:playlistOwnerId(),trackIds:trackId&&trackById(trackId)?[trackId]:[],createdAt:Date.now()};await putPlaylist(playlist);state.playlists.unshift(playlist);state.selectedPlaylistId=playlist.id;renderPlaylists();if(navigate)showView('playlists');toast(trackId?'Đã tạo danh sách và thêm bài hát.':'Đã tạo danh sách phát.');syncPlaylistsToCloud();}
async function addToPlaylist(playlistId,trackId){const playlist=state.playlists.find(item=>item.id===playlistId);if(!playlist)return;if(playlist.trackIds.includes(trackId)){toast('Bài hát đã có trong danh sách này.');return;}playlist.trackIds.push(trackId);await putPlaylist(playlist);renderPlaylists();toast('Đã thêm bài hát vào danh sách.');syncPlaylistsToCloud();}
async function removeFromPlaylist(playlistId,trackId){const playlist=state.playlists.find(item=>item.id===playlistId);if(!playlist)return;playlist.trackIds=playlist.trackIds.filter(id=>id!==trackId);await putPlaylist(playlist);renderPlaylists();syncPlaylistsToCloud();}
let activeTrackAction=null;
function openTrackActions(trackId,collection){const track=trackById(trackId);if(!track||!collection)return;if(collection.type==='add'){openAddToPlaylist(trackId);return;}activeTrackAction={trackId,...collection};const playlist=state.playlists.find(item=>item.id===collection.playlistId);const collectionName=collection.type==='liked'?'Bài hát đã thích':playlist?.title||'Danh sách phát';els['track-actions-title'].textContent=track.title;els['track-actions-subtitle'].textContent=[track.artist||'Chưa rõ nghệ sĩ',collectionName].join(' · ');els['track-remove-from-list'].textContent=collection.type==='liked'?'× Bỏ khỏi bài hát đã thích':`× Xóa khỏi “${collectionName}”`;els['track-remove-from-list'].hidden=false;els['track-add-to-other'].textContent='＋ Thêm vào danh sách khác';els['track-actions-main'].hidden=false;els['track-playlist-chooser'].hidden=true;els['track-action-create-form'].hidden=true;els['track-action-new-playlist-name'].value='';openDialog(els['track-actions-dialog'],'track-actions');}
function openAddToPlaylist(trackId){const track=trackById(trackId);if(!track){toast('Hãy phát một bài hát trước.');return;}activeTrackAction={trackId,type:'add'};els['track-actions-title'].textContent=track.title;els['track-actions-subtitle'].textContent=track.artist||'Chưa rõ nghệ sĩ';els['track-remove-from-list'].hidden=true;els['track-add-to-other'].textContent='＋ Thêm vào danh sách phát';els['track-actions-main'].hidden=false;els['track-playlist-chooser'].hidden=true;els['track-action-create-form'].hidden=true;els['track-action-new-playlist-name'].value='';openDialog(els['track-actions-dialog'],'track-actions');}
function showTrackPlaylistChooser(){if(!activeTrackAction)return;const otherPlaylists=state.playlists.filter(playlist=>playlist.id!==activeTrackAction.playlistId);const emptyMessage=activeTrackAction.type==='add'?'Chưa có danh sách phát để thêm bài.':'Chưa có danh sách khác để thêm bài.';els['track-actions-main'].hidden=true;els['track-action-create-form'].hidden=true;els['track-playlist-chooser'].hidden=false;els['track-playlist-options'].innerHTML=`${otherPlaylists.length?otherPlaylists.map(playlist=>`<button class="track-playlist-option" type="button" data-track-target-playlist="${escapeHTML(playlist.id)}"><span class="playlist-pick-cover">♫</span><span><b>${escapeHTML(playlist.title)}</b><small>${playlist.trackIds.length} bài hát</small></span><strong>＋</strong></button>`).join(''):`<p class="muted track-playlist-empty">${emptyMessage}</p>`}<button class="track-playlist-option create-track-playlist-option" type="button" data-create-track-playlist>＋ Tạo danh sách mới</button>`;els['track-playlist-options'].querySelectorAll('[data-track-target-playlist]').forEach(button=>button.addEventListener('click',async()=>{const action=activeTrackAction;if(!action)return;closeDialog(els['track-actions-dialog'],'track-actions');await addToPlaylist(button.dataset.trackTargetPlaylist,action.trackId);}));els['track-playlist-options'].querySelector('[data-create-track-playlist]').addEventListener('click',()=>{els['track-playlist-chooser'].hidden=true;els['track-action-create-form'].hidden=false;els['track-action-new-playlist-name'].focus();});}
function renderLikedPicker(){const candidates=allTracks().filter(track=>!track.liked);if(!candidates.length){els['liked-add-picker'].innerHTML='<p class="muted">Không còn bài hát nào để thêm. Hãy thêm nhạc vào thư viện trước.</p>';return;}els['liked-add-picker'].innerHTML=candidates.map(track=>`<button class="playlist-pick-row" type="button" data-pick-liked="${escapeHTML(track.id)}"><span class="playlist-pick-cover">${track.coverUrl?`<img src="${escapeHTML(track.coverUrl)}" alt="" loading="lazy">`:'♫'}</span><span><b>${escapeHTML(track.title)}</b><small>${escapeHTML(track.artist)}</small></span><strong>＋</strong></button>`).join('');els['liked-add-picker'].querySelectorAll('[data-pick-liked]').forEach(button=>button.addEventListener('click',async()=>{await toggleLike(button.dataset.pickLiked);renderLikedPicker();}));}
async function deletePlaylist(playlistId){const playlist=state.playlists.find(item=>item.id===playlistId);if(!playlist)return;await deletePlaylistRecord(playlistId);state.playlists=state.playlists.filter(item=>item.id!==playlistId);state.selectedPlaylistId=null;renderPlaylists();toast('Đã xóa danh sách phát.');syncPlaylistsToCloud();}
let pendingPlaylistDeletionId=null;
let playlistDeleteTimer=null;
function requestDeletePlaylist(playlistId){const playlist=state.playlists.find(item=>item.id===playlistId);if(!playlist)return;pendingPlaylistDeletionId=playlistId;let secondsRemaining=5;els['delete-playlist-name'].textContent=`Xóa danh sách “${playlist.title}”?`;els['delete-playlist-countdown'].textContent=String(secondsRemaining);els['delete-playlist-status'].textContent='Vui lòng đợi 5 giây trước khi xác nhận.';els['delete-playlist-confirm'].disabled=true;els['delete-playlist-confirm'].textContent='Đợi 5 giây…';openDialog(els['delete-playlist-dialog'],'delete-playlist');clearInterval(playlistDeleteTimer);playlistDeleteTimer=setInterval(()=>{secondsRemaining-=1;if(secondsRemaining>0){els['delete-playlist-countdown'].textContent=String(secondsRemaining);els['delete-playlist-status'].textContent=`Bạn có thể xác nhận sau ${secondsRemaining} giây.`;return;}clearInterval(playlistDeleteTimer);playlistDeleteTimer=null;els['delete-playlist-countdown'].textContent='✓';els['delete-playlist-status'].textContent='Đã hết thời gian chờ. Hãy xác nhận nếu bạn muốn xóa danh sách.';els['delete-playlist-confirm'].disabled=false;els['delete-playlist-confirm'].textContent='Xác nhận xóa danh sách';},1000);}
function clearPendingPlaylistDeletion(){clearInterval(playlistDeleteTimer);playlistDeleteTimer=null;pendingPlaylistDeletionId=null;}
function renderHomePlaylists(){
  const container=els['home-playlist-list'];
  if(!container)return;
  const recommendations=recommendationTracks();
  const visibleCustom=state.playlists.slice(0,4);
  const customCards=visibleCustom.map(playlist=>{
    const cover=playlistCoverUrl(playlist);
    const art=cover?`<img src="${escapeHTML(cover)}" alt="" loading="lazy">`:'♫';
    const count=(playlist.trackIds||[]).length;
    return `<div class="home-playlist-card"><button class="home-playlist-open" type="button" data-home-open-playlist="${escapeHTML(playlist.id)}"><span class="playlist-card-art">${art}</span><span class="home-playlist-copy"><b>${escapeHTML(playlist.title)}</b><small>${count} bài hát</small></span></button><button class="home-playlist-play" type="button" data-home-play-playlist="${escapeHTML(playlist.id)}" aria-label="Phát danh sách ${escapeHTML(playlist.title)}"${count?'':' disabled'}>▶</button></div>`;
  }).join('');
  const showSmart=recommendations.length>0&&visibleCustom.length<4;
  const smartCard=showSmart?`<div class="home-playlist-card smart-home-playlist"><button class="home-playlist-open" type="button" data-home-open-playlist="for-you"><span class="playlist-card-art smart-art">✦</span><span class="home-playlist-copy"><b>Dành cho bạn</b><small>${recommendations.length} bài · gợi ý theo sở thích</small></span></button><button class="home-playlist-play" type="button" data-home-play-playlist="for-you" aria-label="Phát danh sách Dành cho bạn">▶</button></div>`:'';
  const createCard=`<button class="home-playlist-create" type="button" data-home-create-playlist><span>＋</span><span>Tạo danh sách phát mới</span></button>`;
  container.innerHTML=customCards+smartCard+createCard;
  if(els['home-playlists-view-all']){
    els['home-playlists-view-all'].textContent=state.playlists.length>4?`Xem tất cả (${state.playlists.length}) →`:'Xem tất cả →';
  }
  container.querySelectorAll('[data-home-open-playlist]').forEach(button=>button.addEventListener('click',()=>openPlaylist(button.dataset.homeOpenPlaylist)));
  container.querySelectorAll('[data-home-play-playlist]').forEach(button=>button.addEventListener('click',event=>{event.stopPropagation();playPlaylist(button.dataset.homePlayPlaylist);}));
  container.querySelector('[data-home-create-playlist]')?.addEventListener('click',openCreatePlaylistDialog);
}
function renderPlaylists(){
  renderHomePlaylists();
  if(!els['playlist-grid'])return;
  const validSelection=state.selectedPlaylistId==='for-you'||state.playlists.some(p=>p.id===state.selectedPlaylistId);
  if(!validSelection&&state.playlists.length>0){state.selectedPlaylistId=state.playlists[0].id;}
  const recommendations=recommendationTracks();
  const smartCard=`<button class="playlist-card smart-playlist${state.selectedPlaylistId==='for-you'?' selected':''}" data-open-playlist="for-you"><span class="playlist-card-art smart-art">✦</span><span class="playlist-card-copy"><b>Dành cho bạn</b><small>${recommendations.length} bài · theo lượt thích và lịch sử nghe</small></span><span class="playlist-card-arrow">›</span></button>`;
  const userCards=state.playlists.map(playlist=>{const cover=playlistCoverUrl(playlist);const art=cover?`<img src="${escapeHTML(cover)}" alt="" loading="lazy">`:'♫';return `<div class="playlist-card playlist-card-wrap${state.selectedPlaylistId===playlist.id?' selected':''}"><button class="playlist-card-open" type="button" data-open-playlist="${escapeHTML(playlist.id)}"><span class="playlist-card-art">${art}</span><span class="playlist-card-copy"><b>${escapeHTML(playlist.title)}</b><small>${playlist.trackIds.length} bài hát</small></span><span class="playlist-card-arrow">›</span></button><details class="playlist-card-menu"><summary aria-label="Tùy chọn ${escapeHTML(playlist.title)}" title="Tùy chọn danh sách">⋮</summary><div class="playlist-card-menu-popover"><button type="button" data-play-playlist="${escapeHTML(playlist.id)}">▶ Phát danh sách</button><button type="button" data-download-playlist="${escapeHTML(playlist.id)}">↓ Tải xuống để nghe ngoại tuyến</button><button type="button" data-delete-playlist="${escapeHTML(playlist.id)}">× Xóa danh sách</button></div></details></div>`;}).join('');
  els['playlist-grid'].innerHTML=smartCard+userCards;
  els['playlist-grid'].querySelectorAll('[data-open-playlist]').forEach(button=>button.addEventListener('click',()=>{state.selectedPlaylistId=button.dataset.openPlaylist;renderPlaylists();}));
  els['playlist-grid'].querySelectorAll('[data-play-playlist]').forEach(button=>button.addEventListener('click',()=>{button.closest('details').open=false;playPlaylist(button.dataset.playPlaylist);}));
  els['playlist-grid'].querySelectorAll('[data-download-playlist]').forEach(button=>button.addEventListener('click',()=>{button.closest('details').open=false;downloadPlaylist(button.dataset.downloadPlaylist);}));
  els['playlist-grid'].querySelectorAll('[data-delete-playlist]').forEach(button=>button.addEventListener('click',()=>{button.closest('details').open=false;requestDeletePlaylist(button.dataset.deletePlaylist);}));
  const playlist=state.playlists.find(item=>item.id===state.selectedPlaylistId);
  const smart=state.selectedPlaylistId==='for-you';
  els['playlist-detail'].hidden=!smart&&!playlist;
  if(!smart&&!playlist)return;
  const tracks=smart?recommendations:(playlist.trackIds||[]).map(trackById).filter(Boolean);
  els['playlist-detail-heading'].textContent=smart?'Dành cho bạn':playlist.title;
  els['playlist-detail-count'].textContent=smart?'Tự chọn theo nhạc bạn thích và nghe gần đây':`${tracks.length} bài hát`;
  document.getElementById('playlist-detail-play').disabled=!tracks.length;
  document.getElementById('playlist-detail-delete').hidden=true;
  document.getElementById('playlist-add-toggle').hidden=smart;
  els['playlist-add-picker'].hidden=true;
  renderList(els['playlist-detail-list'],tracks,smart?{collectionActions:{type:'add'}}:{playlistId:playlist.id,collectionActions:{type:'playlist',playlistId:playlist.id}});
  document.getElementById('playlist-detail-play').onclick=()=>tracks[0]&&playTrack(tracks[0].id,tracks);
  document.getElementById('playlist-add-toggle').onclick=()=>{const picker=els['playlist-add-picker'];picker.hidden=!picker.hidden;if(!picker.hidden)renderPlaylistPicker(playlist);};
}
function renderPlaylistPicker(playlist){const candidates=allTracks().filter(track=>!playlist.trackIds.includes(track.id));if(!candidates.length){els['playlist-add-picker'].innerHTML='<p class="muted">Không còn bài hát để thêm.</p>';return;}els['playlist-add-picker'].innerHTML=candidates.map(track=>`<button class="playlist-pick-row" data-pick-track="${escapeHTML(track.id)}"><span class="playlist-pick-cover">${track.coverUrl?`<img src="${escapeHTML(track.coverUrl)}" alt="" loading="lazy">`:'♫'}</span><span><b>${escapeHTML(track.title)}</b><small>${escapeHTML(track.artist)}</small></span><strong>＋</strong></button>`).join('');els['playlist-add-picker'].querySelectorAll('[data-pick-track]').forEach(button=>button.addEventListener('click',()=>addToPlaylist(playlist.id,button.dataset.pickTrack)));}
async function loadUserProfile(){if(!state.supabase||!state.user)return;const metaName=userMetadataName(state.user);const metaAvatar=userMetadataAvatar(state.user);const {data,error}=await state.supabase.from('pink_tune_profiles').select('display_name,avatar_path').eq('user_id',state.user.id).maybeSingle();if(error){console.warn('Pink Tune profile table is not ready:',error.message);state.profile={displayName:metaName,avatarPath:'',avatarUrl:metaAvatar};return;}if(!data&&metaName.length>=2){const seedName=metaName.slice(0,60);state.profile={displayName:seedName,avatarPath:metaAvatar,avatarUrl:metaAvatar};try{await state.supabase.from('pink_tune_profiles').upsert({user_id:state.user.id,display_name:seedName,avatar_path:metaAvatar||null,updated_at:new Date().toISOString()},{onConflict:'user_id',ignoreDuplicates:true});}catch{}return;}state.profile={displayName:data?.display_name||metaName,avatarPath:data?.avatar_path||'',avatarUrl:resolveMediaUrl(data?.avatar_path)||metaAvatar};}
async function saveUserProfile(event){event.preventDefault();if(!state.supabase||!state.user)return;const displayName=els['profile-display-name'].value.trim();const avatarFile=els['profile-avatar-file'].files[0];if(displayName.length<2||displayName.length>60){toast('Tên hiển thị cần dài từ 2 đến 60 ký tự.');return;}if(avatarFile&&(!['image/jpeg','image/png','image/webp'].includes(avatarFile.type)||avatarFile.size>5*1024*1024)){toast('Ảnh đại diện cần là JPG, PNG hoặc WebP và tối đa 5 MB.');return;}const button=els['profile-save-button'];button.disabled=true;button.textContent='Đang lưu…';let avatarPath=state.profile.avatarPath;try{if(avatarFile){const extension={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[avatarFile.type];avatarPath=`profiles/${state.user.id}/${crypto.randomUUID()}.${extension}`;const {error}=await state.supabase.storage.from(CLOUD_BUCKET).upload(avatarPath,avatarFile,{cacheControl:'3600',upsert:false,contentType:avatarFile.type});if(error)throw error;}const {error}=await state.supabase.from('pink_tune_profiles').upsert({user_id:state.user.id,display_name:displayName,avatar_path:avatarPath||null,updated_at:new Date().toISOString()},{onConflict:'user_id'});if(error)throw error;await loadUserProfile();renderProfile();await loadCommunityTracks();toast('Đã cập nhật trang cá nhân.');}catch(error){console.error(error);toast(`Không lưu được hồ sơ: ${error.message}. Hãy chạy migration Supabase mới.`);}finally{button.disabled=false;button.textContent='Lưu hồ sơ';}}
const CLOUD_BUCKET='pink-tune-music';
async function loadCommunityTracks(){if(!state.supabase)return;state.communityLoading=true;renderShared();let {data,error}=await state.supabase.from('pink_tune_tracks').select('id,title,artist,storage_path,cover_path,uploader_id,created_at,duration_seconds').eq('is_published',true).order('created_at',{ascending:false});let hasMediaColumns=true;if(error&&/cover_path|uploader_id|schema cache|column/i.test(error.message||'')){hasMediaColumns=false;({data,error}=await state.supabase.from('pink_tune_tracks').select('id,title,artist,storage_path,created_at,duration_seconds').eq('is_published',true).order('created_at',{ascending:false}));}state.communityLoading=false;if(error){console.error(error);els['cloud-status'].textContent='Không tải được thư viện chung. Kiểm tra cấu hình Supabase và SQL.';state.sharedTracks=[];render();restorePlayback();return;}let profileMap=new Map();if(hasMediaColumns){const uploaderIds=[...new Set((data||[]).map(row=>row.uploader_id).filter(Boolean))];if(uploaderIds.length){const {data:profiles,error:profileError}=await state.supabase.from('pink_tune_profiles').select('user_id,display_name,avatar_path').in('user_id',uploaderIds);if(!profileError)profileMap=new Map((profiles||[]).map(profile=>[profile.user_id,profile]));}}const likedIds=new Set(parseStoredArray('pink-tune-liked-shared'));state.sharedTracks=(data||[]).map(row=>{const profile=profileMap.get(row.uploader_id);return {id:row.id,title:row.title,artist:row.artist,duration:row.duration_seconds?formatTime(row.duration_seconds):'',createdAt:row.created_at,addedAt:Date.parse(row.created_at)||Date.now(),audioUrl:state.supabase.storage.from(CLOUD_BUCKET).getPublicUrl(row.storage_path).data.publicUrl,coverUrl:row.cover_path?state.supabase.storage.from(CLOUD_BUCKET).getPublicUrl(row.cover_path).data.publicUrl:'',uploaderId:row.uploader_id||'',uploaderName:row.uploader_id?(profile?.display_name||'Người dùng Pink Tune'):'',uploaderAvatarUrl:resolveMediaUrl(profile?.avatar_path),isShared:true,liked:likedIds.has(row.id)};});render();restorePlayback();mergePendingQueue();}
function oauthRedirectUrl(){return /^https?:$/.test(location.protocol)?new URL('./',location.href).href:undefined;}
function formatAuthError(message=''){
  const text=String(message||'').trim();
  if(/invalid login credentials/i.test(text))return 'Sai email hoặc mật khẩu.';
  if(/email not confirmed/i.test(text))return 'Email chưa được xác nhận. Hãy mở hộp thư Gmail để bấm liên kết xác nhận rồi đăng nhập.';
  if(/user already registered|already exists/i.test(text))return 'Email này đã có tài khoản. Hãy chuyển sang tab Đăng nhập.';
  if(/password should be at least/i.test(text))return 'Mật khẩu cần có ít nhất 6 ký tự.';
  if(/unsupported provider|provider is not enabled/i.test(text))return 'Đăng nhập Google (Gmail) chưa được bật trên Supabase (Authentication → Providers → Google). Trong lúc chờ bật, bạn có thể tự đăng ký miễn phí bằng Email ngay bên dưới.';
  if(/signups not allowed/i.test(text))return 'Đăng ký tự do đang bị tắt trong cấu hình Supabase.';
  return text||'lỗi kết nối';
}
function setAuthMode(mode='signin'){
  state.authMode=mode==='signup'?'signup':'signin';
  const signup=state.authMode==='signup';
  els['auth-tab-signin']?.classList.toggle('active',!signup);
  els['auth-tab-signup']?.classList.toggle('active',signup);
  els['auth-tab-signin']?.setAttribute('aria-selected',String(!signup));
  els['auth-tab-signup']?.setAttribute('aria-selected',String(signup));
  if(els['auth-signup-fields'])els['auth-signup-fields'].hidden=!signup;
  const pwd=document.getElementById('admin-password');
  const confirmPwd=document.getElementById('admin-password-confirm');
  if(pwd)pwd.setAttribute('autocomplete',signup?'new-password':'current-password');
  if(confirmPwd)confirmPwd.required=signup;
  if(els['auth-submit-button'])els['auth-submit-button'].textContent=signup?'Tạo tài khoản miễn phí':'Đăng nhập';
}
function setGoogleButtonsDisabled(disabled){document.querySelectorAll('[data-google-login]').forEach(btn=>{btn.disabled=disabled;});}
async function checkGoogleAuthAvailability(){
  const config=window.PINK_TUNE_CONFIG||{};
  if(!config.supabaseUrl||!config.supabasePublishableKey)return null;
  try{
    const res=await fetchWithTimeout(`${config.supabaseUrl}/auth/v1/settings`,{headers:{apikey:config.supabasePublishableKey}});
    if(!res.ok)return null;
    const data=await res.json();
    state.googleAuthEnabled=Boolean(data?.external?.google);
    return state.googleAuthEnabled;
  }catch{
    return null;
  }
}
async function signInWithGoogle(){
  if(!state.supabase)await initCloud();
  if(!state.supabase){
    els['cloud-status'].textContent='Chưa kết nối được Supabase. Kiểm tra kết nối Internet rồi thử lại.';
    els['cloud-retry'].hidden=false;
    if(!els['admin-dialog'].open)openDialog(els['admin-dialog'],'admin');
    toast('Chưa kết nối được máy chủ tài khoản.');
    return;
  }
  setGoogleButtonsDisabled(true);
  try{
    const enabled=state.googleAuthEnabled===true?true:await checkGoogleAuthAvailability();
    if(enabled===false){
      const msg=formatAuthError('provider is not enabled');
      els['cloud-status'].textContent=msg;
      setAuthMode('signup');
      if(!els['admin-dialog'].open)openDialog(els['admin-dialog'],'admin');
      toast('Google (Gmail) đang chờ bật trên Supabase. Bạn có thể đăng ký miễn phí bằng Email bên dưới.',5000);
      return;
    }
    els['cloud-status'].textContent='Đang mở chọn tài khoản Google (Gmail)…';
    const redirectTo=oauthRedirectUrl();
    const {error}=await withTimeout(
      state.supabase.auth.signInWithOAuth({
        provider:'google',
        options:{...(redirectTo?{redirectTo}:{}),queryParams:{prompt:'select_account'}}
      }),
      15000,
      'Mở đăng nhập Google mất quá lâu. Kiểm tra kết nối Internet rồi thử lại.'
    );
    if(error)throw error;
  }catch(error){
    console.error('Đăng nhập Google thất bại:',error);
    const msg=formatAuthError(error.message);
    els['cloud-status'].textContent=`Không mở được đăng nhập Google: ${msg}`;
    if(!els['admin-dialog'].open)openDialog(els['admin-dialog'],'admin');
    toast(`Không mở được đăng nhập Google: ${msg}`,4500);
  }finally{
    setGoogleButtonsDisabled(false);
  }
}
function consumeOAuthCallbackError(){
  const query=new URLSearchParams(location.search);
  const hash=new URLSearchParams(location.hash.replace(/^#/,''));
  const errorDesc=query.get('error_description')||hash.get('error_description')||query.get('error')||hash.get('error');
  return errorDesc?formatAuthError(errorDesc):'';
}
function stripOAuthUrlParams(){
  try{
    const url=new URL(location.href);
    let changed=false;
    for(const key of ['code','state','error','error_code','error_description']){
      if(url.searchParams.has(key)){url.searchParams.delete(key);changed=true;}
    }
    if(/access_token=|refresh_token=|error=|error_description=/.test(url.hash)){url.hash='';changed=true;}
    if(changed)history.replaceState(history.state,'',url.pathname+url.search+url.hash);
  }catch{}
}
function showCloudLogin(message){state.admin=false;state.canUpload=false;if(els['auth-dialog-eyebrow'])els['auth-dialog-eyebrow'].textContent='PINK TUNE MIỄN PHÍ';if(els['auth-dialog-title'])els['auth-dialog-title'].textContent='Đăng nhập để đăng nhạc';if(els['auth-dialog-description'])els['auth-dialog-description'].textContent='Đăng nhập miễn phí bằng Google (Gmail) hoặc tự tạo tài khoản bằng email — không cần duyệt qua admin.';if(els['auth-guest-panel'])els['auth-guest-panel'].hidden=false;els['admin-login-form'].hidden=false;els['admin-upload-form'].hidden=true;els['admin-folder-link'].hidden=true;els['admin-account-create'].hidden=true;els['cloud-status'].textContent=message;}
function fetchWithTimeout(input,options={}){const controller=new AbortController();const callerSignal=options.signal;const abortFromCaller=()=>controller.abort();if(callerSignal?.aborted)controller.abort();else callerSignal?.addEventListener('abort',abortFromCaller,{once:true});const timer=setTimeout(()=>controller.abort(),8000);return fetch(input,{...options,signal:controller.signal}).finally(()=>{clearTimeout(timer);callerSignal?.removeEventListener('abort',abortFromCaller);});}
function withTimeout(promise,milliseconds,message){let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(message)),milliseconds);})]).finally(()=>clearTimeout(timer));}
function refreshAccountDataInBackground(){const tasks=[refreshAdminPanel(),loadUserProfile(),loadCommunityTracks()];if(state.db)tasks.push(loadPlaylists());void Promise.allSettled(tasks).then(results=>{results.filter(result=>result.status==='rejected').forEach(result=>console.warn('Không tải được một phần dữ liệu tài khoản Pink Tune:',result.reason));renderProfile();});}
function installAuthListener(){if(state.authListenerInstalled||!state.supabase)return;state.authListenerInstalled=true;state.supabase.auth.onAuthStateChange((event,session)=>{if(event==='INITIAL_SESSION')return;state.user=session?.user||null;state.canUpload=!!session?.user;state.profile={displayName:'',avatarPath:'',avatarUrl:''};state.accountReady=true;state.playHistory=parseStoredArray(historyStorageKey());renderProfile();setTimeout(async()=>{if(session?.user){try{const {data:{user}}=await state.supabase.auth.getUser();if(user){state.user=user;renderProfile();}}catch{}}refreshAccountDataInBackground();},0);});}
async function refreshAdminPanel(){if(!state.supabase){showCloudLogin('Chưa kết nối được Supabase. Kiểm tra kết nối Internet rồi thử lại.');els['admin-login-form'].querySelector('button[type="submit"]').disabled=true;els['cloud-retry'].hidden=false;return;}els['cloud-status'].textContent='Đang kiểm tra phiên đăng nhập…';els['cloud-retry'].hidden=true;els['admin-login-form'].querySelector('button[type="submit"]').disabled=false;try{const {data:{session}}=await withTimeout(state.supabase.auth.getSession(),9000,'Supabase phản hồi quá chậm (hơn 9 giây).');if(!session){showCloudLogin('Đăng nhập miễn phí bằng Google (Gmail) hoặc tự tạo tài khoản email để đăng nhạc công khai.');renderProfile();return;}state.user=session.user;let isAdmin=false;try{const adminResult=await withTimeout(state.supabase.rpc('is_pink_tune_admin'),9000,'Kiểm tra quyền tài khoản quá chậm (hơn 9 giây).');isAdmin=!adminResult.error&&adminResult.data===true;}catch{}state.admin=isAdmin;state.canUpload=true;if(els['auth-dialog-eyebrow'])els['auth-dialog-eyebrow'].textContent='PINK TUNE STUDIO';if(els['auth-dialog-title'])els['auth-dialog-title'].textContent='Đăng nhạc cho mọi người';if(els['auth-dialog-description'])els['auth-dialog-description'].textContent='Tệp tải lên sẽ được lưu trực tuyến để mọi người mở Pink Tune và nghe.';if(els['auth-guest-panel'])els['auth-guest-panel'].hidden=true;els['admin-login-form'].hidden=true;els['admin-upload-form'].hidden=false;els['admin-folder-link'].hidden=!state.admin;els['admin-account-create'].hidden=!state.admin;els['cloud-status'].textContent=state.admin?`Đã đăng nhập quản trị: ${session.user.email}`:`Đã đăng nhập: ${session.user.email} — bạn có thể đăng nhạc miễn phí.`;renderProfile();}catch(error){console.error('Không kiểm tra được trạng thái đăng nhập Pink Tune:',error);showCloudLogin(`Không kiểm tra được tài khoản: ${error.message||'lỗi kết nối Supabase'}. Hãy thử kết nối lại.`);els['cloud-retry'].hidden=false;}}
async function createUploaderAccount(){if(!state.supabase||!state.admin)return;const email=document.getElementById('new-uploader-email').value.trim().toLowerCase();const password=document.getElementById('new-uploader-password').value;const confirmation=document.getElementById('new-uploader-password-confirm').value;if(!/^\S+@\S+\.\S+$/.test(email)||password.length<8||password.length>128){els['cloud-status'].textContent='Nhập email hợp lệ và mật khẩu dài từ 8 đến 128 ký tự.';return;}if(password!==confirmation){els['cloud-status'].textContent='Hai mật khẩu chưa khớp.';return;}const button=els['create-uploader-button'];button.disabled=true;button.textContent='Đang tạo tài khoản…';els['cloud-status'].textContent='Đang tạo tài khoản đăng nhạc…';let result;try{result=await state.supabase.functions.invoke('admin-create-uploader',{body:{email,password}});}catch(error){result={error};}button.disabled=false;button.textContent='＋ Tạo tài khoản thường';if(result.error){let message=result.error.message||'Lỗi kết nối';try{const details=await result.error.context?.json();if(details?.error)message=details.error;}catch{}els['cloud-status'].textContent=`Không tạo được tài khoản: ${message}`;return;}document.getElementById('new-uploader-email').value='';document.getElementById('new-uploader-password').value='';document.getElementById('new-uploader-password-confirm').value='';els['cloud-status'].textContent=`Đã tạo tài khoản đăng nhạc: ${result.data.email}. Hãy gửi email và mật khẩu cho người dùng.`;}
async function initCloud(){const config=window.PINK_TUNE_CONFIG||{};els['cloud-status'].textContent='Đang kết nối Supabase…';els['cloud-retry'].hidden=true;const oauthError=consumeOAuthCallbackError();if(!config.supabaseUrl||!config.supabasePublishableKey){showCloudLogin('Thiếu cấu hình Supabase. Hãy kiểm tra tệp supabase-config.js.');els['admin-login-form'].querySelector('button[type="submit"]').disabled=true;els['cloud-retry'].hidden=false;state.accountReady=true;renderProfile();return;}if(!window.supabase?.createClient){showCloudLogin('Không tải được thư viện kết nối Supabase. Kiểm tra Internet rồi thử lại.');els['admin-login-form'].querySelector('button[type="submit"]').disabled=true;els['cloud-retry'].hidden=false;state.accountReady=true;renderProfile();return;}try{state.supabase=state.supabase||window.supabase.createClient(config.supabaseUrl,config.supabasePublishableKey,{auth:{autoRefreshToken:true,persistSession:true,detectSessionInUrl:true,flowType:'pkce'}});installAuthListener();renderProfile();void checkGoogleAuthAvailability();els['cloud-status'].textContent='Đang kiểm tra phiên đăng nhập…';const {data:{session}}=await withTimeout(state.supabase.auth.getSession(),9000,'Supabase phản hồi quá chậm (hơn 9 giây).');stripOAuthUrlParams();state.user=session?.user||null;state.canUpload=!!session?.user;if(session?.user){try{const {data:{user}}=await state.supabase.auth.getUser();if(user)state.user=user;}catch{}}state.accountReady=true;state.playHistory=parseStoredArray(historyStorageKey());renderProfile();if(oauthError){toast(`Đăng nhập Google không thành công: ${oauthError}`,5000);els['cloud-status'].textContent=`Đăng nhập Google không thành công: ${oauthError}`;}refreshAccountDataInBackground();}catch(error){console.error('Không khởi tạo được Pink Tune Cloud:',error);state.accountReady=true;showCloudLogin(`Kết nối Supabase thất bại: ${error.message||'lỗi mạng'}. Hãy thử lại.`);els['admin-login-form'].querySelector('button[type="submit"]').disabled=!state.supabase;els['cloud-retry'].hidden=false;renderProfile();}}
async function uploadLargeAudio(file,storagePath){const config=window.PINK_TUNE_CONFIG;const {data:{session}}=await state.supabase.auth.getSession();if(!session)throw new Error('Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.');if(!window.tus?.Upload)throw new Error('Không tải được trình tải tệp lớn. Hãy tải lại trang.');const projectHost=new URL(config.supabaseUrl).hostname;const projectRef=projectHost.split('.')[0];return new Promise((resolve,reject)=>{const upload=new window.tus.Upload(file,{endpoint:`https://${projectRef}.storage.supabase.co/storage/v1/upload/resumable`,retryDelays:[0,3000,5000,10000,20000],headers:{authorization:`Bearer ${session.access_token}`,apikey:config.supabasePublishableKey,'x-upsert':'false'},uploadDataDuringCreation:true,removeFingerprintOnSuccess:true,metadata:{bucketName:CLOUD_BUCKET,objectName:storagePath,contentType:file.type||'application/octet-stream',cacheControl:'3600'},chunkSize:6*1024*1024,onError:reject,onProgress:(sent,total)=>{els['cloud-status'].textContent=`Đang tải lên ${Math.floor(sent/total*100)}%…`;},onSuccess:()=>resolve()});upload.findPreviousUploads().then(previous=>{if(previous.length)upload.resumeFromPreviousUpload(previous[0]);upload.start();}).catch(reject);});}
function formatUploadSize(bytes){const value=Number(bytes)||0;if(value<1024)return `${value} B`;const units=['KB','MB','GB'];const unit=Math.min(Math.floor(Math.log(value)/Math.log(1024))-1,units.length-1);return `${(value/1024**(unit+1)).toLocaleString('vi-VN',{maximumFractionDigits:1})} ${units[unit]}`;}
async function sha256Buffer(buffer){if(!crypto.subtle)throw new Error('Trình duyệt hiện tại không hỗ trợ kiểm tra tệp an toàn.');const digest=await crypto.subtle.digest('SHA-256',buffer);return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');}
async function findDuplicateCommunityTracks(file){
  if(!crypto.subtle)throw new Error('Trình duyệt hiện tại không hỗ trợ kiểm tra tệp an toàn.');
  const rows=[];
  const pageSize=250;
  for(let offset=0;;offset+=pageSize){
    const {data,error}=await state.supabase.from('pink_tune_tracks').select('id,title,artist,storage_path,created_at,duration_seconds,file_size').eq('is_published',true).or(`file_size.eq.${file.size},file_size.eq.0`).order('created_at',{ascending:false}).range(offset,offset+pageSize-1);
    if(error)throw new Error(`Không truy vấn được thư viện: ${error.message}`);
    rows.push(...(data||[]));
    if(!data||data.length<pageSize)break;
  }
  if(!rows.length)return [];
  const fileHash=await sha256Buffer(await file.arrayBuffer());
  const matches=[];
  for(let index=0;index<rows.length;index++){
    const row=rows[index];
    let cached=state.communityHashes.get(row.id);
    if(!cached){
      els['cloud-status'].textContent=`Đang so sánh tệp với bài ${index+1}/${rows.length}: ${row.title}…`;
      const audioUrl=state.supabase.storage.from(CLOUD_BUCKET).getPublicUrl(row.storage_path).data.publicUrl;
      const controller=new AbortController();
      const timeout=setTimeout(()=>controller.abort(),120000);
      try{
        const response=await fetch(audioUrl,{signal:controller.signal,cache:'force-cache'});
        if(!response.ok)throw new Error(`máy chủ trả về ${response.status}`);
        const audioBytes=await response.arrayBuffer();
        cached={hash:await sha256Buffer(audioBytes),size:audioBytes.byteLength};
        state.communityHashes.set(row.id,cached);
      }catch(error){
        throw new Error(`Không thể đối chiếu bài “${row.title}”: ${error.message||'lỗi tải tệp'}`);
      }finally{clearTimeout(timeout);}
    }
    if(cached.hash===fileHash){
      const existing=state.sharedTracks.find(track=>track.id===row.id);
      matches.push({...row,actualFileSize:Number(row.file_size)||cached.size,uploaderName:existing?.uploaderName||(existing?.uploaderId?'Tài khoản Pink Tune':'Chưa có thông tin người đăng')});
    }
  }
  return matches;
}
function describeDuplicateTracks(file,matches){const dateFormat=new Intl.DateTimeFormat('vi-VN',{dateStyle:'medium',timeStyle:'short'});const details=matches.slice(0,5).map((track,index)=>{const createdAt=track.created_at?dateFormat.format(new Date(track.created_at)):'Không rõ';return `${index+1}. ${track.title} — ${track.artist||'Chưa rõ nghệ sĩ'}\n   Mã bài: ${track.id}\n   Người đăng: ${track.uploaderName}\n   Ngày đăng: ${createdAt}\n   Dung lượng: ${formatUploadSize(track.actualFileSize||track.file_size)}`;});if(matches.length>5)details.push(`… và ${matches.length-5} bản trùng khác.`);return `Tệp “${file.name}” (${formatUploadSize(file.size)}) trùng hoàn toàn với nhạc đã có (đối chiếu SHA-256). Bài mới chưa được tải lên.\n\nBài đã có trong thư viện:\n${details.join('\n\n')}`;}
async function uploadCommunityTrack(event){event.preventDefault();if(!state.supabase||!state.canUpload)return;const file=document.getElementById('shared-audio-file').files[0];const coverFile=document.getElementById('shared-cover-file').files[0];if(!file)return;if(file.size>50*1024*1024){els['cloud-status'].textContent='Tệp vượt quá giới hạn 50 MB.';return;}if(coverFile&&(!['image/jpeg','image/png','image/webp'].includes(coverFile.type)||coverFile.size>5*1024*1024)){els['cloud-status'].textContent='Ảnh bìa cần là JPG, PNG hoặc WebP và tối đa 5 MB.';return;}const title=document.getElementById('upload-title').value.trim()||titleFromFile(file.name);const artist=document.getElementById('upload-artist').value.trim();const extension=(file.name.split('.').pop()||'audio').toLowerCase().replace(/[^a-z0-9]/g,'')||'audio';const storagePath=`${crypto.randomUUID()}.${extension}`;const coverExtension=coverFile?({'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[coverFile.type]):'';const coverPath=coverFile?`covers/${crypto.randomUUID()}.${coverExtension}`:null;const button=els['upload-submit'];button.disabled=true;button.textContent='Đang kiểm tra tệp…';els['cloud-status'].textContent='Đang kiểm tra xem tệp nhạc đã có trong thư viện chưa…';let checkingDuplicates=true;const uploadFile=async(target,path)=>{if(target.size>6*1024*1024)return uploadLargeAudio(target,path);const {error}=await state.supabase.storage.from(CLOUD_BUCKET).upload(path,target,{cacheControl:'3600',upsert:false,contentType:target.type||'application/octet-stream'});if(error)throw error;};try{const duplicates=await findDuplicateCommunityTracks(file);if(duplicates.length){els['cloud-status'].textContent=describeDuplicateTracks(file,duplicates);toast(`Tệp đã trùng với “${duplicates[0].title}” — ${duplicates[0].artist||'chưa rõ nghệ sĩ'}.`,6000);return;}checkingDuplicates=false;button.textContent='Đang tải lên…';els['cloud-status'].textContent='Đang tải tệp lên thư viện chung…';try{await uploadFile(file,storagePath);if(coverFile)await uploadFile(coverFile,coverPath);}catch(error){await state.supabase.storage.from(CLOUD_BUCKET).remove([storagePath,...(coverPath?[coverPath]:[])]);throw new Error(`Tải tệp thất bại: ${error.message}`);}const {error:rowError}=await state.supabase.from('pink_tune_tracks').insert({title,artist,storage_path:storagePath,cover_path:coverPath,uploader_id:state.user.id,file_size:file.size,is_published:true});if(rowError){await state.supabase.storage.from(CLOUD_BUCKET).remove([storagePath,...(coverPath?[coverPath]:[])]);throw new Error(`Không lưu được thông tin bài hát: ${rowError.message}.`);}els['cloud-status'].textContent='Đã đăng bài hát. Mọi người có thể nghe trong thư viện chung.';document.getElementById('admin-upload-form').reset();await loadCommunityTracks();toast('Đã đăng nhạc lên Pink Tune cho mọi người.');}catch(error){console.error(error);els['cloud-status'].textContent=checkingDuplicates?`Không thể hoàn tất kiểm tra trùng lặp: ${error.message}. Tệp chưa được tải lên; hãy thử lại.`:error.message;toast(checkingDuplicates?'Chưa tải lên vì không kiểm tra được nhạc trùng.':error.message,5000);}finally{button.disabled=false;button.textContent='↑ Tải lên thư viện chung';}}

function goOfflineMode({initial=false}={}){if(!state.downloads.length){if(!initial)toast('Bạn đang offline và chưa có bài hát tải xuống.',4000);return;}state.activeFolder=DOWNLOADS_FOLDER;render();showView('library',{pushHistory:!initial,scroll:!initial});toast('Không có mạng — đã mở nhạc tải xuống.',4000);}
window.addEventListener('offline',()=>{if(state.db)goOfflineMode();});
window.addEventListener('online',()=>{toast('Đã có mạng trở lại.');loadCommunityTracks().catch(()=>{});backfillDownloadCovers().catch(()=>{});});
function openPicker(){fileInput.click();}
function activeView(){return document.querySelector('.view.active')?.id.replace('view-','')||'home';}
function showView(view,{pushHistory=true,scroll=true}={}){if(!document.getElementById(`view-${view}`))view='home';const previous=activeView();if(pushHistory&&view!==previous)history.pushState({pinkTune:true,view,layer:'view'},'',location.href);document.querySelectorAll('.view').forEach(el=>el.classList.toggle('active',el.id===`view-${view}`));document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));if(view==='search')els['search-input'].focus({preventScroll:true});if(view==='profile')renderProfile();if(view==='recent')renderRecentHistory();if(view==='artist')renderArtistPage();if(view==='playlists')renderPlaylists();if(view==='community')renderShared();if(scroll)window.scrollTo({top:0,behavior:(view==='profile'||view==='community')?'auto':'smooth'});}
function showNowPlaying({fromHistory=false}={}){if(!state.currentId)return;if(state.playerCloseTimer){clearTimeout(state.playerCloseTimer);state.playerCloseTimer=null;}const wasHidden=els['now-playing-screen'].hidden;if(wasHidden&&!fromHistory)history.pushState({pinkTune:true,view:activeView(),overlay:'player'},'',location.href);const open=()=>{els['player-cover'].style.viewTransitionName='none';els['full-cover'].style.viewTransitionName='album-art';els['now-playing-screen'].hidden=false;els['now-playing-screen'].classList.remove('is-closing');els['now-playing-screen'].setAttribute('aria-hidden','false');updatePlayer();window.PinkTuneHooks?.refreshLayout();};if(document.startViewTransition&&!matchMedia('(prefers-reduced-motion: reduce)').matches){if(wasHidden){els['player-cover'].style.viewTransitionName='album-art';els['full-cover'].style.viewTransitionName='none';}document.startViewTransition(open);}else open();}
function hideNowPlaying({fromHistory=false}={}){const screen=els['now-playing-screen'];if(screen.hidden||screen.classList.contains('is-closing'))return;if(!fromHistory&&history.state?.overlay==='player'){history.back();return;}screen.setAttribute('aria-hidden','true');const close=()=>{screen.hidden=true;screen.classList.remove('is-closing');els['full-cover'].style.viewTransitionName='none';els['player-cover'].style.viewTransitionName='album-art';};if(document.startViewTransition&&!matchMedia('(prefers-reduced-motion: reduce)').matches){document.startViewTransition(close);return;}if(matchMedia('(prefers-reduced-motion: reduce)').matches){close();return;}screen.classList.add('is-closing');state.playerCloseTimer=setTimeout(()=>{state.playerCloseTimer=null;close();},220);}
function openDialog(dialog,overlay){if(dialog.open)return;history.pushState({pinkTune:true,view:activeView(),overlay},'',location.href);dialog.showModal();}
function closeDialog(dialog,overlay,{fromHistory=false}={}){if(!dialog.open)return;if(!fromHistory&&history.state?.overlay===overlay){history.back();return;}dialog.close();}
let exitBackUntil=0;
let leavingApp=false;
function guardAppExit(){if(Date.now()<exitBackUntil){exitBackUntil=0;leavingApp=true;setTimeout(()=>history.back(),0);setTimeout(()=>{leavingApp=false;},700);return;}exitBackUntil=Date.now()+2200;toast('Nhấn nút quay lại lần nữa để thoát Pink Tune.');history.pushState({pinkTune:true,view:'home',layer:'guard'},'',location.href);}
function syncNavigation(event){
  const target=event.state;
  if(leavingApp){if(target?.pinkTune){setTimeout(()=>history.back(),0);return;}leavingApp=false;return;}
  if(els['admin-dialog'].open){els['admin-dialog'].close();return;}
  if(els['queue-dialog'].open){els['queue-dialog'].close();return;}
  if(els['create-playlist-dialog'].open){els['create-playlist-dialog'].close();return;}
  if(els['track-actions-dialog'].open){els['track-actions-dialog'].close();return;}
  if(els['delete-playlist-dialog'].open){els['delete-playlist-dialog'].close();return;}
  if(!els['now-playing-screen'].hidden&&target?.overlay!=='player'){hideNowPlaying({fromHistory:true});return;}
  if(target?.overlay==='player'){showNowPlaying({fromHistory:true});return;}
  if(!target?.pinkTune){guardAppExit();return;}
  if(target.layer==='root'&&target.view==='home'){guardAppExit();return;}
  exitBackUntil=0;showView(target.view||'home',{pushHistory:false,scroll:false});
}
function initNavigationHistory(){const saved=history.state?.pinkTune?history.state:null;const view=saved?.view||'home';history.replaceState({pinkTune:true,view,layer:'root'},'',location.href);history.pushState({pinkTune:true,view,layer:'guard'},'',location.href);showView(view,{pushHistory:false,scroll:false});window.addEventListener('popstate',syncNavigation);}

initNavigationHistory();

document.addEventListener('click',e=>{const nav=e.target.closest('[data-view]');if(nav){if(nav instanceof HTMLAnchorElement)e.preventDefault();if(nav.dataset.view==='community')state.activeCommunityArtist=null;showView(nav.dataset.view);}});
['sidebar-import','import-hero','feature-import','empty-import','library-import','library-empty-import'].forEach(id=>document.getElementById(id).addEventListener('click',openPicker));
document.getElementById('folder-import').addEventListener('click',()=>folderInput.click());
fileInput.addEventListener('change',()=>importFiles(fileInput.files));folderInput.addEventListener('change',()=>importFiles(folderInput.files));
document.getElementById('show-all-folders').addEventListener('click',()=>{state.activeFolder=null;render();});
document.getElementById('quick-import').addEventListener('click',openPicker);
document.getElementById('open-now-playing').addEventListener('click',showNowPlaying);
document.getElementById('close-now-playing').addEventListener('click',()=>hideNowPlaying());
document.getElementById('full-toggle-play').addEventListener('click',togglePlay);document.getElementById('full-next').addEventListener('click',nextTrack);document.getElementById('full-previous').addEventListener('click',previousTrack);document.getElementById('full-shuffle').addEventListener('click',toggleShuffle);document.getElementById('full-repeat').addEventListener('click',cycleRepeat);
for(const buttonId of ['full-download','player-download'])document.getElementById(buttonId).addEventListener('click',event=>{event.stopPropagation();const id=state.currentId;if(!id)return;const p=downloadTrack(id);updateFullDownloadButton(trackById(id));p.catch(()=>{}).finally(()=>updateFullDownloadButton(trackById(state.currentId)));});
document.getElementById('full-like').addEventListener('click',()=>state.currentId&&toggleLike(state.currentId));document.getElementById('full-queue').addEventListener('click',()=>openAddToPlaylist(state.currentId));document.getElementById('full-open-queue').addEventListener('click',()=>openDialog(els['queue-dialog'],'queue'));
document.getElementById('play-all').addEventListener('click',()=>{const tracks=state.activeFolder===DOWNLOADS_FOLDER?state.downloads:state.activeFolder?state.tracks.filter(t=>(t.folder||'Nhạc của tôi')===state.activeFolder):[...state.tracks,...state.downloads.filter(download=>!state.tracks.some(track=>track.id===download.id))];if(tracks[0])playTrack(tracks[0].id,tracks);});
document.getElementById('play-liked').addEventListener('click',()=>likedTracks()[0]&&playTrack(likedTracks()[0].id,likedTracks()));
els['liked-add-toggle'].addEventListener('click',()=>{els['liked-add-picker'].hidden=!els['liked-add-picker'].hidden;els['liked-add-toggle'].setAttribute('aria-expanded',String(!els['liked-add-picker'].hidden));if(!els['liked-add-picker'].hidden)renderLikedPicker();});
els['track-add-to-other'].addEventListener('click',showTrackPlaylistChooser);els['track-playlist-back'].addEventListener('click',()=>{els['track-playlist-chooser'].hidden=true;els['track-actions-main'].hidden=false;});els['track-action-create-back'].addEventListener('click',()=>{els['track-action-create-form'].hidden=true;els['track-playlist-chooser'].hidden=false;});els['track-remove-from-list'].addEventListener('click',async()=>{const action=activeTrackAction;if(!action)return;closeDialog(els['track-actions-dialog'],'track-actions');if(action.type==='liked'){await toggleLike(action.trackId);toast('Đã bỏ bài hát khỏi danh sách yêu thích.');}else{await removeFromPlaylist(action.playlistId,action.trackId);toast('Đã xóa bài hát khỏi danh sách.');}});els['close-track-actions'].addEventListener('click',()=>closeDialog(els['track-actions-dialog'],'track-actions'));els['track-actions-dialog'].addEventListener('cancel',event=>{event.preventDefault();closeDialog(els['track-actions-dialog'],'track-actions');});els['track-actions-dialog'].addEventListener('close',()=>{activeTrackAction=null;});els['track-action-create-form'].addEventListener('submit',async event=>{event.preventDefault();const action=activeTrackAction;const title=els['track-action-new-playlist-name'].value.trim();if(!action)return;if(title.length<2||title.length>60){toast('Tên danh sách cần dài từ 2 đến 60 ký tự.');return;}closeDialog(els['track-actions-dialog'],'track-actions');await createPlaylist(title,{trackId:action.trackId,navigate:false});});
els['delete-playlist-confirm'].addEventListener('click',async()=>{const playlistId=pendingPlaylistDeletionId;if(!playlistId||els['delete-playlist-confirm'].disabled)return;els['delete-playlist-confirm'].disabled=true;pendingPlaylistDeletionId=null;closeDialog(els['delete-playlist-dialog'],'delete-playlist');await deletePlaylist(playlistId);});els['delete-playlist-cancel'].addEventListener('click',()=>closeDialog(els['delete-playlist-dialog'],'delete-playlist'));els['delete-playlist-dialog'].addEventListener('cancel',event=>{event.preventDefault();closeDialog(els['delete-playlist-dialog'],'delete-playlist');});els['delete-playlist-dialog'].addEventListener('close',clearPendingPlaylistDeletion);
document.getElementById('new-playlist-button').addEventListener('click',openCreatePlaylistDialog);document.getElementById('close-create-playlist').addEventListener('click',()=>closeDialog(els['create-playlist-dialog'],'create-playlist'));els['create-playlist-dialog'].addEventListener('cancel',event=>{event.preventDefault();closeDialog(els['create-playlist-dialog'],'create-playlist');});els['create-playlist-form'].addEventListener('submit',async event=>{event.preventDefault();const title=document.getElementById('new-playlist-name').value.trim();if(title.length<2||title.length>60){toast('Tên danh sách cần dài từ 2 đến 60 ký tự.');return;}closeDialog(els['create-playlist-dialog'],'create-playlist');await createPlaylist(title);});
els['community-home-shuffle']?.addEventListener('click',()=>playCommunityRandom());
for(const shuffleId of ['community-library-shuffle','community-view-shuffle'])els[shuffleId]?.addEventListener('click',()=>{const active=state.activeCommunityArtist?communityArtistGroups().find(g=>g.key===state.activeCommunityArtist):null;playCommunityRandom(active?.tracks);});
for(const toggleId of ['show-all-community-artists','community-view-show-all-artists'])els[toggleId]?.addEventListener('click',()=>{if(state.activeCommunityArtist)state.activeCommunityArtist=null;else state.showAllCommunityArtists=!state.showAllCommunityArtists;renderShared();});
els['community-back']?.addEventListener('click',()=>{if(history.state?.layer==='view')history.back();else showView('home');});
els['community-retry-button']?.addEventListener('click',async()=>{if(!state.supabase)await initCloud();else await loadCommunityTracks();});
els['toggle-play'].addEventListener('click',togglePlay);document.getElementById('next-button').addEventListener('click',nextTrack);document.getElementById('previous-button').addEventListener('click',previousTrack);els['shuffle-button'].addEventListener('click',toggleShuffle);els['repeat-button'].addEventListener('click',cycleRepeat);els['player-like'].addEventListener('click',()=>state.currentId&&toggleLike(state.currentId));
els['artist-page-play'].addEventListener('click',()=>{const tracks=artistTracks();if(tracks.length)playTrack(tracks[0].id,tracks);});
els['seek-bar'].addEventListener('input',()=>{if(Number.isFinite(audio.duration))audio.currentTime=audio.duration*(Number(els['seek-bar'].value)/1000);});els['full-seek'].addEventListener('input',()=>{if(Number.isFinite(audio.duration))audio.currentTime=audio.duration*(Number(els['full-seek'].value)/1000);});els['volume-bar'].addEventListener('input',()=>audio.volume=Number(els['volume-bar'].value));audio.volume=Number(els['volume-bar'].value);
audio.addEventListener('timeupdate',()=>{const progress=Number.isFinite(audio.duration)?String(Math.round(audio.currentTime/audio.duration*1000)):'0';els['current-time'].textContent=formatTime(audio.currentTime);els['full-current-time'].textContent=formatTime(audio.currentTime);els['seek-bar'].value=progress;els['full-seek'].value=progress;window.PinkTuneHooks?.syncProgress(audio.currentTime,audio.duration);updateMediaPosition();});audio.addEventListener('loadedmetadata',()=>{const duration=formatTime(audio.duration);els['duration'].textContent=duration;els['full-duration'].textContent=duration;window.PinkTuneHooks?.syncProgress(audio.currentTime,audio.duration);updateMediaPosition();const t=trackById(state.currentId);if(t){t.duration=duration;if(state.downloads.some(item=>item.id===t.id))putDownload(t);else if(!t.isShared)putTrack(t);render();}});audio.addEventListener('play',updatePlayer);audio.addEventListener('pause',()=>{updatePlayer();savePlayback();});let lastPlaybackSave=0;audio.addEventListener('timeupdate',()=>{const now=Date.now();if(now-lastPlaybackSave>2000){lastPlaybackSave=now;savePlayback();}});window.addEventListener('pagehide',savePlayback);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')savePlayback();});audio.addEventListener('ended',nextTrack);audio.addEventListener('error',()=>{if(state.currentId)toast('Trình duyệt không hỗ trợ định dạng của tệp này.');});
els['search-input'].addEventListener('input',e=>{state.query=e.target.value;if(state.query&&!document.querySelector('#view-search').classList.contains('active'))showView('search');renderSearch();});document.getElementById('queue-button').addEventListener('click',()=>openDialog(els['queue-dialog'],'queue'));document.getElementById('close-queue').addEventListener('click',()=>closeDialog(els['queue-dialog'],'queue'));
els['queue-dialog'].addEventListener('cancel',event=>{event.preventDefault();closeDialog(els['queue-dialog'],'queue');});
document.getElementById('artist-back').addEventListener('click',()=>history.back());
document.getElementById('admin-button').addEventListener('click',async()=>{openDialog(els['admin-dialog'],'admin');await refreshAdminPanel();});document.getElementById('close-admin').addEventListener('click',()=>closeDialog(els['admin-dialog'],'admin'));els['admin-dialog'].addEventListener('cancel',event=>{event.preventDefault();closeDialog(els['admin-dialog'],'admin');});document.getElementById('cloud-retry').addEventListener('click',async()=>{await initCloud();});
document.querySelectorAll('[data-google-login]').forEach(btn=>btn.addEventListener('click',signInWithGoogle));
document.querySelectorAll('[data-auth-mode]').forEach(btn=>btn.addEventListener('click',()=>setAuthMode(btn.dataset.authMode)));
document.getElementById('admin-login-form').addEventListener('submit',async event=>{
  event.preventDefault();
  if(!state.supabase){els['cloud-status'].textContent='Chưa kết nối được Supabase. Thử kết nối lại trước khi đăng nhập.';els['cloud-retry'].hidden=false;return;}
  const email=document.getElementById('admin-email').value.trim().toLowerCase();
  const password=document.getElementById('admin-password').value;
  const submitButton=els['auth-submit-button']||els['admin-login-form'].querySelector('button[type="submit"]');
  if(state.authMode==='signup'){
    const confirmPassword=document.getElementById('admin-password-confirm')?.value||'';
    const displayName=(document.getElementById('auth-signup-name')?.value||'').trim();
    if(password.length<6){els['cloud-status'].textContent='Mật khẩu cần có ít nhất 6 ký tự.';return;}
    if(password!==confirmPassword){els['cloud-status'].textContent='Hai mật khẩu nhập lại chưa khớp.';return;}
    submitButton.disabled=true;
    els['cloud-status'].textContent='Đang tạo tài khoản miễn phí…';
    try{
      const redirectTo=oauthRedirectUrl();
      const {data,error}=await withTimeout(
        state.supabase.auth.signUp({
          email,
          password,
          options:{...(redirectTo?{emailRedirectTo:redirectTo}:{}),...(displayName?{data:{full_name:displayName}}:{})}
        }),
        20000,
        'Đăng ký mất hơn 20 giây. Kiểm tra kết nối Internet rồi thử lại.'
      );
      if(error){els['cloud-status'].textContent=`Đăng ký thất bại: ${formatAuthError(error.message)}`;return;}
      if(data.user&&Array.isArray(data.user.identities)&&data.user.identities.length===0){
        setAuthMode('signin');
        els['cloud-status'].textContent='Email này đã có tài khoản. Hãy nhập mật khẩu để đăng nhập.';
        return;
      }
      if(data.session){
        await refreshAdminPanel();
        toast('Đăng ký thành công! Bạn đã có thể đăng nhạc miễn phí.');
      }else{
        setAuthMode('signin');
        els['cloud-status'].textContent=`Đã tạo tài khoản! Hãy mở hộp thư ${email} (kiểm tra cả Spam) để bấm liên kết xác nhận rồi đăng nhập.`;
        toast('Đã gửi email xác nhận tài khoản.',4500);
      }
    }catch(error){
      console.error('Đăng ký Pink Tune thất bại:',error);
      els['cloud-status'].textContent=`Không kết nối được để đăng ký: ${formatAuthError(error.message)}. Hãy thử lại.`;
      els['cloud-retry'].hidden=false;
    }finally{submitButton.disabled=false;}
    return;
  }
  submitButton.disabled=true;
  els['cloud-status'].textContent='Đang đăng nhập…';
  try{
    const {error}=await withTimeout(state.supabase.auth.signInWithPassword({email,password}),20000,'Đăng nhập mất hơn 20 giây. Kiểm tra kết nối Internet rồi thử lại.');
    if(error){els['cloud-status'].textContent=`Đăng nhập thất bại: ${formatAuthError(error.message)}`;return;}
    await refreshAdminPanel();
    toast('Đăng nhập thành công!');
  }catch(error){
    console.error('Đăng nhập Pink Tune thất bại:',error);
    els['cloud-status'].textContent=`Không kết nối được để đăng nhập: ${formatAuthError(error.message)}. Hãy thử lại.`;
    els['cloud-retry'].hidden=false;
  }finally{submitButton.disabled=false;}
});
document.getElementById('admin-upload-form').addEventListener('submit',uploadCommunityTrack);document.getElementById('admin-signout').addEventListener('click',async()=>{await state.supabase?.auth.signOut();await refreshAdminPanel();});els['create-uploader-button'].addEventListener('click',createUploaderAccount);
async function openProfileStudio(mode='signin'){setAuthMode(mode);openDialog(els['admin-dialog'],'admin');if(!state.supabase)await initCloud();await refreshAdminPanel();}
document.getElementById('profile-login').addEventListener('click',()=>openProfileStudio('signin'));
els['home-email-login']?.addEventListener('click',()=>openProfileStudio('signin'));
els['settings-email-login']?.addEventListener('click',()=>openProfileStudio('signin'));
document.getElementById('profile-upload').addEventListener('click',()=>openProfileStudio('signin'));
document.getElementById('profile-admin-upload').addEventListener('click',()=>openProfileStudio('signin'));
document.getElementById('profile-signout').addEventListener('click',async()=>{await state.supabase?.auth.signOut();await refreshAdminPanel();renderProfile();toast('Đã đăng xuất tài khoản.');});
els['profile-edit-form'].addEventListener('submit',saveUserProfile);
document.getElementById('back-button').addEventListener('click',()=>history.back());document.getElementById('forward-button').addEventListener('click',()=>history.forward());
const mainContent=document.querySelector('.main-content');
mainContent.addEventListener('dragover',event=>{if([...event.dataTransfer.types].includes('Files')){event.preventDefault();event.dataTransfer.dropEffect='copy';mainContent.classList.add('is-dragging');}});
mainContent.addEventListener('dragleave',event=>{if(!event.relatedTarget||!mainContent.contains(event.relatedTarget))mainContent.classList.remove('is-dragging');});
mainContent.addEventListener('drop',event=>{if([...event.dataTransfer.types].includes('Files')){event.preventDefault();mainContent.classList.remove('is-dragging');importFiles(event.dataTransfer.files);}});
if('mediaSession'in navigator){const session=navigator.mediaSession;const registerMediaAction=(action,handler)=>{try{session.setActionHandler(action,handler);}catch{}};registerMediaAction('play',togglePlay);registerMediaAction('pause',()=>audio.pause());registerMediaAction('stop',()=>{audio.pause();audio.currentTime=0;updatePlayer();});registerMediaAction('previoustrack',previousTrack);registerMediaAction('nexttrack',nextTrack);registerMediaAction('seekbackward',details=>{audio.currentTime=Math.max(0,audio.currentTime-(details.seekOffset||10));});registerMediaAction('seekforward',details=>{audio.currentTime=Math.min(audio.duration||Infinity,audio.currentTime+(details.seekOffset||10));});registerMediaAction('seekto',details=>{if(Number.isFinite(details.seekTime)){if(details.fastSeek&&typeof audio.fastSeek==='function')audio.fastSeek(details.seekTime);else audio.currentTime=details.seekTime;}});}
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();state.installPrompt=e;els['install-button'].hidden=false;});els['install-button'].addEventListener('click',async()=>{if(!state.installPrompt){toast('Dùng menu trình duyệt rồi chọn “Cài đặt ứng dụng” hoặc “Thêm vào màn hình chính”.');return;}state.installPrompt.prompt();await state.installPrompt.userChoice;state.installPrompt=null;els['install-button'].hidden=true;});window.addEventListener('appinstalled',()=>{els['install-button'].hidden=true;toast('Đã cài Pink Tune vào điện thoại.');});
const updateDialog=document.getElementById('update-dialog');
const updateButton=document.getElementById('apply-update');
const updateStatus=document.getElementById('update-status');
let appRegistration=null;
let pendingWorker=null;
let updateApproved=false;
function offerAppUpdate(worker){if(!worker)return;pendingWorker=worker;if(!updateDialog.open)updateDialog.showModal();}
updateButton.addEventListener('click',()=>{pendingWorker=pendingWorker||appRegistration?.waiting;if(!pendingWorker){updateStatus.textContent='Đang kiểm tra bản cập nhật…';appRegistration?.update().catch(()=>{});return;}updateApproved=true;updateButton.disabled=true;updateButton.textContent='Đang cập nhật…';updateStatus.textContent='Đang cài đặt phiên bản mới. App sẽ tự mở lại sau giây lát.';if(navigator.serviceWorker.controller===pendingWorker){window.__pinkTuneReloading=true;location.reload();return;}pendingWorker.postMessage({type:'ACTIVATE_UPDATE'});});
updateDialog.addEventListener('cancel',event=>event.preventDefault());
if('serviceWorker'in navigator&&location.protocol!=='file:'){
  navigator.serviceWorker.addEventListener('controllerchange',()=>{if(updateApproved&&!window.__pinkTuneReloading){window.__pinkTuneReloading=true;location.reload();}});
  navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(registration=>{
    appRegistration=registration;
    const checkInstalledWorker=()=>{const installing=registration.installing;if(!installing)return;const inspect=()=>{if(installing.state==='installed'&&navigator.serviceWorker.controller)offerAppUpdate(registration.waiting||installing);};installing.addEventListener('statechange',inspect);inspect();};
    if(registration.waiting&&navigator.serviceWorker.controller)offerAppUpdate(registration.waiting);
    registration.addEventListener('updatefound',checkInstalledWorker);
    checkInstalledWorker();
    registration.update().catch(()=>{});
  }).catch(()=>{});
}
window.PinkTuneHooks?.init({audio});
openDB().then(async db=>{state.db=db;state.tracks=await getTracks();state.downloads=await getDownloads();prepareDownloadCovers();backfillDownloadCovers().catch(()=>{});state.tracks.sort((a,b)=>a.addedAt-b.addedAt);state.playHistory=parseStoredArray(historyStorageKey());await loadPlaylists();render();restorePlayback();if(!navigator.onLine)goOfflineMode({initial:true});}).catch(()=>toast('Không thể mở thư viện lưu trên thiết bị.'));
// Wait for supabase CDN to load (it uses defer, may finish after app.js)
function waitForSupabaseThenInit(retries=20){console.log('[PinkTune] waitForSupabaseThenInit retries='+retries+' supabase='+(!!window.supabase?.createClient));if(window.supabase?.createClient){initCloud().then(()=>{if(!state.supabase){state.accountReady=true;renderProfile();}}).catch((e)=>{console.error('[PinkTune] initCloud promise rejected:',e);state.accountReady=true;renderProfile();});}else if(retries>0){setTimeout(()=>waitForSupabaseThenInit(retries-1),200);}else{console.error('[PinkTune] Gave up waiting for supabase CDN');state.accountReady=true;showCloudLogin('Không tải được thư viện Supabase. Kiểm tra kết nối Internet rồi tải lại trang.');els['cloud-retry'].hidden=false;renderProfile();}}
waitForSupabaseThenInit();
