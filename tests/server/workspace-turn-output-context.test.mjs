import test from 'node:test';
import assert from 'node:assert/strict';
import {workspaceTurnOutputContext} from '../../apps/headless-server/src/workspace-turn-output-context.mjs';
function fixture(){
 const state={context:{actorId:'actor',generation:1,expiresAt:1000},current:true,allowed:true,server:'server'};
 const actors={isCurrent:context=>state.current&&context.actorId==='actor'};
 const collaboration={executionContext:async(thread,options)=>{assert.equal(thread,'thread');assert.deepEqual(options,{turnId:'turn'});return{context:{...state.context},authorityId:'authority'};},delegation:(thread,turn,id)=>{assert.equal(thread,'thread');assert.equal(turn,'turn');assert.equal(id,'authority');return{context:state.context};},execution:{serverForThread:()=>state.server,serverId:null},conversationAllowed:(context,scope,capability)=>{assert.deepEqual(scope,{serverId:state.server,threadId:'thread'});assert.equal(capability,'execution.delegate');return state.allowed;}};
 return{state,actors,collaboration,threadId:'thread',turnId:'turn'};
}
test('public default preserves native output authority without requiring any provider identity',async()=>{
 const f=fixture(),result=await workspaceTurnOutputContext(f);assert.equal(result.executionPrincipal,undefined);assert.equal(result.resourceOwner.id,'actor');assert.equal(result.validUntil,1000);assert.ok(Object.isFrozen(result));assert.ok(Object.isFrozen(result.actorContext));assert.ok(Object.isFrozen(result.resourceOwner));result.resourceOwner.assertCurrent();
});
test('every original delegation, Actor and scope fence remains active on an existing context',async()=>{
 for(const revoke of [s=>s.context={...s.context,actorId:'other'},s=>s.context={...s.context,generation:2},s=>s.context={...s.context,expiresAt:2000},s=>s.current=false,s=>s.allowed=false,s=>s.server=null]){
  const f=fixture(),result=await workspaceTurnOutputContext(f);revoke(f.state);assert.throws(()=>result.resourceOwner.assertCurrent(),/authority revoked/);
 }
});
test('internal output remains readable when a provider selector is unavailable',async()=>{
 const f=fixture();
 const result=await workspaceTurnOutputContext({...f,selectIdentity:()=>{throw Error('External credential unavailable');}});
 result.resourceOwner.assertCurrent();
 assert.equal(result.executionPrincipal,undefined);
});
