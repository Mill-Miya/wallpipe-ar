/* Math shared by the live placement and spatial tests. No pose writes. */
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 root.WallPipeSpatialPose=api;
})(typeof window!=='undefined'?window:globalThis,function(){
 'use strict';
 function validPosition(p){return !!p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z);}
 function validFrame(reality){
  const q=reality?.rotation;
  const m=reality?.intrinsics;
  return validPosition(reality?.position)&&validPosition(q)&&Number.isFinite(q.w)&&
   Math.abs(q.x*q.x+q.y*q.y+q.z*q.z+q.w*q.w-1)<.05&&m?.length===16&&
   m.every(Number.isFinite)&&Math.abs((m[0]*m[5]-m[1]*m[4])*m[11]*m[14])>1e-9;
 }
 function centerRay(THREE,camera,inverseProjection){
  // Use the projection actually supplied to the renderer. This also works
  // when the principal point changes with the camera crop or orientation.
  inverseProjection.copy(camera.projectionMatrix).invert();
  return new THREE.Vector3(0,0,.5).applyMatrix4(inverseProjection)
   .transformDirection(camera.matrixWorld);
 }
 function createPlacementFrame(THREE){
  const inverse=new THREE.Matrix4(),relative=new THREE.Matrix4();
  const position=new THREE.Vector3(),rotation=new THREE.Quaternion(),scale=new THREE.Vector3();
  let armed=false;
  return Object.freeze({
   capture(anchor){
    // Anchor is a direct child of the world scene. Exclude display magnification
    // so changing the scale slider cannot change the diagnostic distance units.
    inverse.compose(anchor.position,anchor.quaternion,scale.set(1,1,1)).invert();
    armed=true;
   },
   relativeTo(camera){
    if(!armed)return null;
    relative.multiplyMatrices(inverse,camera.matrixWorld).decompose(position,rotation,scale);
    return {position:position.toArray(),rotation:rotation.toArray()};
   },
   clear(){armed=false;}
  });
 }
 function compareLateralTravel(start,end,physicalMeters){
  const a=start.cameraAfterRender.relativeCamera.position,b=end.cameraAfterRender.relativeCamera.position;
  const sdkA=start.sdk.position,sdkB=end.sdk.position;
  const delta=[sdkB.x-sdkA.x,sdkB.y-sdkA.y,sdkB.z-sdkA.z];
  const axis=start.anchor.slice(0,3);
  const axisLength=Math.hypot(...axis);
  const sdkLateral=axis.reduce((sum,value,i)=>sum+value*delta[i],0)/axisLength;
  const angle=(x,z)=>Math.atan2(x,z);
  const degrees=radians=>radians*180/Math.PI;
  const wrap=radians=>Math.atan2(Math.sin(radians),Math.cos(radians));
  const initial=angle(a[0],a[2]);
  return {
   physicalMeters,sdkLateral,sdkTotal:Math.hypot(...delta),sdkLateralRatio:sdkLateral/physicalMeters,
   renderDisplacement:b.map((value,i)=>value-a[i]),initialOpticalDepth:a[2],
   observedAngle:degrees(wrap(angle(b[0],b[2])-initial)),
   idealAngleAtSdkDepth:a[2]>0?degrees(angle(a[0]+physicalMeters,a[2])-initial):null
  };
 }
 return Object.freeze({validPosition,validFrame,centerRay,createPlacementFrame,compareLateralTravel});
});
