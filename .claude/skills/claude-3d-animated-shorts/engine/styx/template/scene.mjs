import * as THREE from 'three';
import {createStyxActor,defineStyxCharacter} from '/styx/characters.mjs';
import {makeStyxEffects} from '/styx/effects.mjs';
import {makeEpisodePost} from '/post.js';
import {addStyxLighting,applyHdriEnvironment,configureShadowLight} from '/styx/lighting.mjs';
import {applyEnvironmentLighting,createSkyDome,createSwayingTree} from '/styx/environment.mjs';
import {createStyxEnvironment,STYX_ENVIRONMENT_PRESETS} from '/styx/production-environments.mjs';
import {seatStyxActor} from '/styx/styx-motion.mjs';
import {sampleCameraMovement} from '/production/camera.mjs';

const query=new URLSearchParams(location.search);
const width=Number(query.get('w'))||540, height=Number(query.get('h'))||960;
const renderer=new THREE.WebGLRenderer({preserveDrawingBuffer:true,antialias:true,powerPreference:'high-performance'});
renderer.setSize(width,height);
renderer.shadowMap.enabled=true;
renderer.shadowMap.type=THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const scene=new THREE.Scene();
scene.background=new THREE.Color('#8cbed2');
const camera=new THREE.PerspectiveCamera(34,width/height,.04,70);
const lights=addStyxLighting(scene,'day',{shadows:true});
const {sun,sky}=lights;
configureShadowLight(sun,{mapSize:2048,extent:10});
sun.position.set(11,12,10);
sun.intensity=3.2;
sky.intensity=0.62;

const plan=await fetch('./plan.json').then(r=>{
  if(!r.ok) throw new Error('Episode plan could not be loaded');
  return r.json();
});
const opening=plan.assets.environments.find(asset=>asset.id===plan.shots[0]?.environment);
if(opening?.hdri){
  await applyHdriEnvironment(renderer,scene,new URL(opening.hdri,import.meta.url));
}

const environmentSets=new Map();
for(const asset of plan.assets.environments){
  if(Object.hasOwn(STYX_ENVIRONMENT_PRESETS,asset.id)){
    const set=createStyxEnvironment(scene,asset.id);
    set.group.visible=false;
    environmentSets.set(asset.id,set);
  }else if(asset.path?.toLowerCase().endsWith('.glb')){
    const {loadStyxSet}=await import('/styx/set-model.mjs');
    const {root,animations}=await loadStyxSet(scene,new URL(asset.path,import.meta.url));
    const mixer=new THREE.AnimationMixer(root);
    for(const clip of animations)mixer.clipAction(clip).play();
    root.visible=false;
    environmentSets.set(asset.id,{group:root,update:seconds=>mixer.setTime(seconds)});
  }
}

const fallbackGroup=new THREE.Group();
scene.add(fallbackGroup);
const floor=new THREE.Mesh(new THREE.PlaneGeometry(45,45),new THREE.MeshStandardMaterial({color:'#c2a57d',roughness:0.88}));
floor.rotation.x=-Math.PI/2;
floor.receiveShadow=true;
fallbackGroup.add(floor);
const skyDome=createSkyDome(fallbackGroup,{radius:55,cloudCount:5,birdCount:2});
const trees=[createSwayingTree(fallbackGroup,-1.5,-3.1),createSwayingTree(fallbackGroup,2.2,-4.4,{seed:6})];
const fallback={group:fallbackGroup,update(seconds){
  skyDome.update(seconds);
  for(const tree of trees)tree.update(seconds);
}};

let activeEnvironment=null;
function activateEnvironment(id,seconds){
  const active=environmentSets.get(id)??fallback;
  for(const set of environmentSets.values())set.group.visible=set===active;
  fallbackGroup.visible=active===fallback;
  if(activeEnvironment!==active){
    if(active.lighting){
      applyEnvironmentLighting(scene,lights,active.lighting);
    }else if(activeEnvironment?.lighting){
      applyEnvironmentLighting(scene,lights,'daylight',skyDome);
    }
    activeEnvironment=active;
  }
  active.update(seconds);
}

// Bench seat & demonstration prop, retained for the generic starter set only
const demoProps=new THREE.Group();
scene.add(demoProps);
const benchSeat=new THREE.Mesh(new THREE.BoxGeometry(.95,.44,.42),new THREE.MeshStandardMaterial({color:'#8b5d3b',roughness:0.78}));
benchSeat.position.set(.92,.22,-.62);
benchSeat.castShadow=true;
benchSeat.receiveShadow=true;
demoProps.add(benchSeat);

const block=new THREE.Mesh(new THREE.BoxGeometry(.34,.72,.36),new THREE.MeshStandardMaterial({color:'#bf573c',roughness:0.72}));
block.position.set(.18,.36,-.2);
block.castShadow=true;
block.receiveShadow=true;
demoProps.add(block);

const castResponse=await fetch('./cast.json');
if (!castResponse.ok) throw new Error('Episode cast could not be loaded');
const {lead,support}=await castResponse.json();
const engineer=createStyxActor(scene,{who:defineStyxCharacter(lead.id,lead),p:[-.56,0,0],expr:'proud',act:'present'});
const seatedPos=seatStyxActor({x:.92,z:-.62,seatY:.44},{scale:support.look?.scale ?? 1,clearance:.24,facingYaw:0});
const witness=createStyxActor(scene,{who:defineStyxCharacter(support.id,support),p:seatedPos,sit:true,expr:'worried',act:'think'});
const staging={floorY:0,radius:.15,obstacles:[{minX:.01,maxX:.35,minZ:-.38,maxZ:-.02}]};
engineer.state.staging=staging;
witness.state.gaze=[.18,.7,-.2];

const effects=makeStyxEffects(scene);
// Physically lit Styx characters enabled by default, no vignette, restrained bloom
const post=makeEpisodePost(renderer,scene,camera,{vignette:false,litCharacters:true,bloom:0.05});

window.DUR=plan.duration;
window.frame=seconds=>{
  const frame=Math.round(seconds*plan.fps);
  const shot=plan.shots.find(range=>frame>=range.start&&frame<range.end);
  activateEnvironment(shot?.environment??opening?.id,seconds);
  demoProps.visible=activeEnvironment===fallback;
  const cameraEvent=plan.tracks.camera.find(event=>frame>=event.start&&frame<event.end);
  const progress=cameraEvent?(frame-cameraEvent.start)/Math.max(1,cameraEvent.end-cameraEvent.start-1):0;
  const movement=cameraEvent?.movement??cameraEvent?.preset;
  const offset=movement?sampleCameraMovement(movement,progress,cameraEvent.intensity):{x:0,y:0,z:0,fov:0,roll:0,focus:0};
  const shotDistance={
    'extreme-close-up':2.8,'close-up':3.5,'medium-close-up':4.3,medium:5.75,wide:8.5,'extreme-wide':12,
    'over-the-shoulder':4.4,'point-of-view':4.6,'low-angle':5.4,'high-angle':5.4,'top-down':6,
    macro:3.2,'cross-section':6,'environmental-reveal':9,reaction:3.6,
  }[shot?.framing]??5.75;
  let target=new THREE.Vector3(.22,.71,0);
  let cameraLift=1.04;
  if(shot?.target===lead.id){target=engineer.getAnchor('head');cameraLift=.25;}
  else if(shot?.target===support.id){target=witness.getAnchor('head');cameraLift=.25;}
  const angle=.04+seconds*.12;
  const distance=shotDistance+offset.z;
  camera.position.set(target.x+Math.sin(angle)*distance+Math.cos(angle)*offset.x,
    target.y+cameraLift+offset.y,target.z+Math.cos(angle)*distance-Math.sin(angle)*offset.x);
  camera.fov=Math.max(20,Math.min(60,34+offset.fov));
  camera.lookAt(target);
  camera.rotateZ(offset.roll);
  camera.updateProjectionMatrix();
  engineer.state.act=frame<20?'present':'cheer';
  engineer.state.hands={right:frame<20?'point':'open'};
  engineer.state.lf=frame<20?frame:frame-20;
  witness.state.act=frame<20?'think':'shrug';
  witness.state.expr=frame<20?'worried':'surprised';
  witness.state.lf=frame<20?frame:frame-20;
  effects.update(frame,{burst:{frame:20,origin:[.18,.72,-.2]},flow:{frame:46,end:119,origin:[.12,.54,-.04]}});
  post.render(seconds);
  return renderer.domElement.toDataURL('image/jpeg',.94);
};
window.ready=true;
