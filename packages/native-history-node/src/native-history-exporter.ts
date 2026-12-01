/** Python's stdlib exposes SQLite's incremental, read-only BLOB handle. Node's
 * SQLite API does not. This helper runs only inside the storage Worker; neither
 * canonical Item bodies nor a full Turn cross the Worker/Host channel. */
export const NATIVE_HISTORY_EXPORTER = String.raw`
import sys,os,json,sqlite3,hashlib,pathlib,re,time,uuid,urllib.parse
q=json.load(sys.stdin);home=pathlib.Path(q['home']).resolve();stage=pathlib.Path(q['path']);blobdir=pathlib.Path(q['blobs']);deadline=q['deadline'];cancel=q.get('cancel')
chunk=1048576;budget=8388608
os.umask(0o077)
def sqlite_ro_uri(p):
 s=str(p)
 if s.startswith('\\\\'):return 'file:'+urllib.parse.quote(s,safe='/:\\')+'?mode=ro'
 u=p.as_uri()
 if u.startswith('file://') and not u.startswith('file:///'):return 'file:'+urllib.parse.quote(s,safe='/:\\')+'?mode=ro'
 return u+'?mode=ro'
def check():
 if time.time()*1000>=deadline or cancel and os.path.exists(cancel):raise RuntimeError('Transcript read cancelled')
def canonical(p):
 p=pathlib.Path(p).resolve(strict=True)
 if not p.is_relative_to(home):raise RuntimeError('Native history escaped HOME')
 return p
def header(p):
 with canonical(p).open('rb') as f:
  line=f.readline(chunk+1)
 if len(line)>chunk:raise RuntimeError('Native lineage metadata exceeds budget')
 try:
  value=json.loads(line);return value.get('payload',{}) if value.get('type')=='session_meta' else {}
 except ValueError:return {}
def locate(id):
 if not re.fullmatch('[a-zA-Z0-9_-]{1,128}',id):raise RuntimeError('Invalid rollout identity')
 candidates=[]
 for folder in ['sessions','archived_sessions']:
  root=home/folder
  if root.exists():
   for p in root.rglob('*'+id+'.jsonl'):
    check();candidates.append(canonical(p))
 if len(candidates)!=1:raise RuntimeError('Native lineage source is unavailable or ambiguous')
 return candidates[0]
def physical(path,meta,fallback):
 match=re.search(r'([0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})[.]jsonl$',str(path))
 return match.group(1) if match else meta.get('rollout_id',fallback)
segments=[];seen=set();p=canonical(q['source']);end=None;id=q['threadId'];required=[]
while True:
 check();meta=header(p);id=physical(p,meta,id)
 if id in seen:raise RuntimeError('Native lineage cycle')
 seen.add(id);base=meta.get('history_base');start=base['end_ordinal_exclusive']+1 if base else (1 if meta else 0)
 required.append((id,end['end_byte_offset'] if end else q.get('sourceBytes',p.stat().st_size)))
 if end is not None:
  bound=end['end_byte_offset']
  if not isinstance(bound,int) or bound<0 or bound>p.stat().st_size:raise RuntimeError('Native lineage cutoff escaped source')
  with p.open('rb') as source:
   if bound:source.seek(bound-1);assert source.read(1)==b'\n'
 # Attached forks deliberately hide the source prefix. The local post-abort
 # records remain the authoritative history segment, as in Native HistoryPage.
 attached=bool(meta.get('attached_thread')) and base is not None
 if attached:
  # Attached/reverted lineage has additional native fork-cut semantics. Keep
  # that authority in Native instead of guessing from a partial rollout.
  print('null');sys.exit(0)
 if attached:
  with p.open('rb') as source:
   for _ in range(128):
    check();line=source.readline(chunk+1)
    if not line or len(line)>chunk:break
    value=json.loads(line);payload=value.get('payload',{})
    if value.get('type')=='event_msg' and payload.get('type')=='turn_aborted':start=max(start,value.get('ordinal',start-1)+1);break
 segments.append((id,start,end['end_ordinal_exclusive'] if end else None))
 if not base or attached:break
 id=base['thread_id'];end=base;p=locate(id)
segments.reverse();dbpath=canonical(home/'thread_history_1.sqlite')
db=sqlite3.connect(sqlite_ro_uri(dbpath),uri=True,timeout=1);db.row_factory=sqlite3.Row;db.execute('PRAGMA query_only=ON');db.execute('BEGIN')
cols={row[1] for row in db.execute('PRAGMA table_info(thread_items)')}
if not {'thread_id','turn_id','item_id','rollout_ordinal','item_json'}.issubset(cols):print('null');sys.exit(0)
turncols={row[1] for row in db.execute('PRAGMA table_info(thread_turns)')}
if not {'thread_id','turn_id'}.issubset(turncols):print('null');sys.exit(0)
if not any(db.execute('SELECT 1 FROM thread_turns WHERE thread_id=? AND turn_id=? LIMIT 1',(sid,q['turnId'])).fetchone() for sid,_,_ in segments):print('null');sys.exit(0)
progresscols={row[1] for row in db.execute('PRAGMA table_info(thread_history_projection_state)')}
if not {'thread_id','next_rollout_byte_offset'}.issubset(progresscols):print('null');sys.exit(0)
for sid,boundary in required:
 progress=db.execute('SELECT next_rollout_byte_offset FROM thread_history_projection_state WHERE thread_id=?',(sid,)).fetchone()
 if progress is None or progress[0]<boundary:print('{"pending":true}');sys.exit(0)
clockcols=[name for name in ['started_at_ms','completed_at_ms'] if name in cols]
fields=['rowid','item_id','rollout_ordinal']+(['item_type'] if 'item_type' in cols else [])+clockcols
metadata=q['metadata'];items=[];blobs=[];digest=hashlib.sha256();size=0
stage.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
with stage.open('xb') as out:
 def put(data):
  global size
  check();out.write(data);digest.update(data);size+=len(data)
 put(json.dumps(metadata,ensure_ascii=False,separators=(',',':')).encode()[:-1]+b',"items":[')
 for sid,start,end in segments:
  sql='SELECT '+','.join(fields)+' FROM thread_items WHERE thread_id=? AND turn_id=? AND rollout_ordinal>=?';args=[sid,q['turnId'],start]
  if end is not None:sql+=' AND rollout_ordinal<?';args.append(end)
  sql+=' ORDER BY rollout_ordinal,item_id'
  for row in db.execute(sql,args):
   check()
   if items:put(b',')
   begin=size;h=hashlib.sha256();chunks=[];kind=row['item_type'] if 'item_type' in cols else None
   with db.blobopen('thread_items','item_json',row['rowid'],readonly=True) as source:
    length=len(source)
    if length<=budget:
     item=json.loads(source.read());assert item['id']==row['item_id'];kind=item.get('type')
     item.pop('outputBlobRef',None);item.pop('historyDetail',None)
     for name in clockcols:item['startedAtMs' if name=='started_at_ms' else 'completedAtMs']=row[name]
     refs={}
     for key in ['aggregatedOutput','output','result','structuredResult','contentItems','results']:
      value=item.get(key)
      if value is None:continue
      raw=(value if isinstance(value,str) else json.dumps(value,ensure_ascii=False,separators=(',',':'))).encode()
      if len(raw)<=1024:continue
      sha=hashlib.sha256(raw).hexdigest();blobdir.mkdir(parents=True,exist_ok=True,mode=0o700);target=blobdir/(sha+'.blob')
      if not target.exists():
       primary=home.parent/'cache/transcripts'/blobdir.name/(sha+'.blob');linked=False
       if primary!=target and primary.exists() and primary.stat().st_size==len(raw):
        verifier=hashlib.sha256()
        with primary.open('rb') as prior:
         for piece in iter(lambda:prior.read(chunk),b''):check();verifier.update(piece)
        if verifier.hexdigest()==sha:
         try:os.link(primary,target);linked=True
         except FileExistsError:linked=True
         except OSError:pass
       if not linked:
        temporary=target.with_name('.blob-'+str(uuid.uuid4()))
        try:
         with temporary.open('xb') as blob:blob.write(raw)
         try:os.link(temporary,target)
         except FileExistsError:pass
        finally:temporary.unlink(missing_ok=True)
      refs[key]={'sha256':sha,'byteSize':len(raw),'encoding':'utf8' if isinstance(value,str) else 'json'}
      item[key]=raw[:1024].decode('utf8',errors='replace');blobs.append({'hash':sha,'size':len(raw)})
     if refs:item['outputBlobRef']=refs
     data=json.dumps(item,ensure_ascii=False,separators=(',',':')).encode();h.update(data);put(data)
    else:
     while True:
      check();data=source.read(chunk)
      if not data:break
      h.update(data);chunks.append(hashlib.sha256(data).hexdigest());put(data)
   descriptor={'id':row['item_id'],'type':kind,'offset':begin,'bytes':size-begin,'sha256':h.hexdigest()}
   if chunks:descriptor['chunks']=chunks
   for name in clockcols:descriptor['startedAtMs' if name=='started_at_ms' else 'completedAtMs']=row[name]
   items.append(descriptor)
 put(b']}\n')
db.rollback();db.close()
print(json.dumps({'path':str(stage),'bytes':size,'sha256':digest.hexdigest(),'items':items,'blobs':blobs,'metadata':metadata},separators=(',',':')))
`;
