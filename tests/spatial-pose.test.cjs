'use strict';
const assert=require('node:assert/strict');
const pose=require('../js/spatial-pose.js');
const gate=require('../js/tracking-gate.js');
const good={
 position:{x:.5,y:1.6,z:0},rotation:{x:0,y:0,z:0,w:1},
 intrinsics:Float32Array.from([1.2,0,0,0,0,2,0,0,.15,-.1,-1.01,-1,0,0,-.04,0]),
 trackingStatus:'NORMAL'
};
assert(pose.validFrame(good));
assert(!pose.validFrame({...good,position:{...good.position,z:NaN}}));
assert(!pose.validFrame({...good,rotation:{...good.rotation,w:0}}));
assert(!pose.validFrame({...good,intrinsics:good.intrinsics.slice(0,15)}));
assert(!pose.validFrame({...good,intrinsics:new Float32Array(16)}));
assert(!pose.validFrame({trackingStatus:'NORMAL'}));
const state=gate.createState();
const feed=(sample)=>gate.update(state,pose.validFrame(sample)?sample.trackingStatus:'INITIALIZING');
for(let i=0;i<25;i++)assert.equal(feed({trackingStatus:'NORMAL'}),false);
for(let i=0;i<9;i++)assert.equal(feed(good),false);
assert.equal(feed(good),true);
for(let i=0;i<2;i++)assert.equal(feed(null),true);
assert.equal(feed(null),false);
console.log('PASS valid 6DoF + optics required for stable placement, invalid frame hysteresis');
