/** Legacy Native can lack a persisted Item projection. Its authoritative
 * one-Turn reply is drained to a private file off the control event loop;
 * only bounded Item ranges are subsequently decoded by the storage Worker. */
export const NATIVE_HISTORY_RPC_READER = String.raw`
import sys,os,json,socket,struct,base64,hashlib,time,urllib.parse,pathlib
q=json.load(sys.stdin);os.umask(0o077);deadline=q['deadline'];stop=q.get('cancel');endpoint=q['socket'];cap=128*1024*1024
def check():
 if time.time()*1000>=deadline or stop and os.path.exists(stop):raise RuntimeError('History read cancelled')
if endpoint.startswith('ws://'):
 u=urllib.parse.urlsplit(endpoint);s=socket.create_connection((u.hostname,u.port),timeout=1);path=u.path or '/';host=u.netloc
else:
 s=socket.socket(socket.AF_UNIX);s.settimeout(1);s.connect(endpoint);path='/';host='localhost'
def take(n):
 result=bytearray()
 while len(result)<n:
  check()
  try:data=s.recv(min(65536,n-len(result)))
  except socket.timeout:continue
  if not data:raise RuntimeError('Native history connection closed')
  result.extend(data)
 return bytes(result)
def send(value,opcode=1):
 data=json.dumps(value,separators=(',',':')).encode() if opcode==1 else value;mask=os.urandom(4);size=len(data)
 head=bytes([128|opcode,128|size]) if size<126 else bytes([128|opcode,254])+struct.pack('!H',size) if size<65536 else bytes([128|opcode,255])+struct.pack('!Q',size)
 s.sendall(head+mask+bytes(b^mask[i%4] for i,b in enumerate(data)))
key=base64.b64encode(os.urandom(16)).decode();auth='';token=pathlib.Path(q['home'])/'native-listener.token'
if endpoint.startswith('ws://') and token.exists():auth='Authorization: Bearer '+token.read_text().strip()+'\r\n'
s.sendall(('GET '+path+' HTTP/1.1\r\nHost: '+host+'\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: '+key+'\r\n'+auth+'\r\n').encode())
head=bytearray()
while not head.endswith(b'\r\n\r\n'):
 if len(head)>=16384:raise RuntimeError('Native handshake exceeds budget')
 head.extend(take(1))
if not head.startswith(b'HTTP/1.1 101 '):raise RuntimeError('Native handshake refused')
def receive(target=None):
 total=0;small=bytearray();out=open(target,'xb') if target else None
 try:
  while True:
   check();a,b=take(2);opcode=a&15;length=b&127
   if length==126:length=struct.unpack('!H',take(2))[0]
   elif length==127:length=struct.unpack('!Q',take(8))[0]
   if b&128:raise RuntimeError('Invalid masked server frame')
   if opcode==8:raise RuntimeError('Native history socket closed')
   if opcode in (9,10):
    if length>125:raise RuntimeError('Invalid control frame')
    data=take(length)
    if opcode==9:send(data,10)
    continue
   if opcode not in (0,1):raise RuntimeError('Unexpected Native frame')
   total+=length
   if total>cap or not target and total>1048576:raise RuntimeError('Native legacy response exceeds byte budget')
   while length:
    data=take(min(65536,length));length-=len(data)
    if out:out.write(data)
    else:small.extend(data)
   if a&128:return total if target else bytes(small)
 finally:
  if out:out.close()
send({'id':'init','method':'initialize','params':{'clientInfo':{'name':'opencraft-bounded-history','version':'1'},'capabilities':{'experimentalApi':True}}})
while True:
 value=json.loads(receive())
 if value.get('id')=='init':
  if 'error' in value:raise RuntimeError('Native history initialization refused')
  break
send({'method':'initialized'})
send({'id':'history-export','method':'thread/turns/list','params':q['params']})
# This read-only client never subscribes to a Thread. Unsolicited lifecycle
# notifications are small and are skipped without interpreting their payloads.
while True:
 size=receive(q['path'])
 with open(q['path'],'rb') as f:prefix=f.read(1024)
 if b'"history-export"' in prefix:break
 os.unlink(q['path'])
s.close();print(json.dumps({'bytes':size}))
`;
