'use strict';
const assert=require('node:assert/strict');
const {create,estimate}=require('../js/spatial-reference.js');
const points=Array.from({length:24},(_,id)=>({
 id,confidence:1,position:{x:(id%6)*.13,y:Math.floor(id/6)*.15,z:(id%4)*.07}
}));
const shift={x:.12,y:-.08,z:.06};
const move=(source,delta)=>source.map(({id,confidence,position:p})=>({
 id,confidence,position:{x:p.x+delta.x,y:p.y+delta.y,z:p.z+delta.z}
}));
const near=(a,b)=>Math.abs(a-b)<1e-10;
const compare=(a,b)=>['x','y','z'].every(axis=>near(a[axis],b[axis]));
const pair=(after)=>points.map((point,i)=>({before:point.position,after:after[i].position}));
assert.equal(estimate(pair(move(points,{x:1,y:1,z:0})),1).kind,'large-shift');
const scaleChanged=points.map(point=>({...point,position:Object.fromEntries(
 Object.entries(point.position).map(([k,v])=>[k,v*1.36]))}));
assert.equal(estimate(pair(scaleChanged),1).kind,'inconsistent');
const scattered=points.map((point,i)=>i%2?point:move([point],shift)[0]);
assert.equal(estimate(pair(scattered),1).kind,'inconsistent');
assert.equal(estimate(pair(points).slice(0,7),1).kind,'few-matches');
const line=points.map((_,i)=>({before:{x:i*.1,y:0,z:0},after:{x:i*.1+.2,y:0,z:0}}));
assert.equal(estimate(line,1).kind,'inconsistent');

const ref=create();
const sample=(now,input=points,normal=true,rotation={x:0,y:0,z:0,w:1})=>ref.sample({now,normal,points:input,rotation});
sample(0);sample(150,points,true,{x:0,y:.7071,z:0,w:.7071});sample(300);
assert.deepEqual(ref.capture(310,1),{points:24,headingBins:2});
const moved=move(points,shift);
assert.equal(sample(450,moved).correction,undefined);
assert.equal(sample(600,moved).correction,undefined);
assert.equal(sample(650,moved,false),null);
assert.equal(sample(750,moved).correction,undefined);
assert.equal(sample(900,moved).correction,undefined);
assert(compare(sample(1050,moved).correction,shift));
assert.equal(sample(1200,[]).kind,'few-matches');
assert.equal(sample(1350,moved).correction,undefined,'Keep the last confirmed reference during loss');
assert.equal(sample(1500).correction,undefined);
assert.equal(sample(1650).correction,undefined);
assert(compare(sample(1800).correction,{x:0,y:0,z:0}));
ref.reset();
assert.deepEqual(ref.capture(1900,1),{points:0,headingBins:0});
assert.equal(sample(2100,moved).kind,'few-matches');
console.log('PASS: fixed feature reference, confirmation, discontinuity, scale, loss and return');
