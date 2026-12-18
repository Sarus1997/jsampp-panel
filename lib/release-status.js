'use strict';
const version=v=>/^v?(\d+)\.(\d+)\.(\d+)$/.exec(v||'')?.slice(1).map(Number);
function newer(a,b){const x=version(a),y=version(b);if(!x||!y)return false;for(let i=0;i<3;i++){if(x[i]!==y[i])return x[i]>y[i];}return false;}
async function releaseStatus(current,info,request=fetch){const repo=info?.repository;if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo||''))return {current,configured:false};const response=await request('https://api.github.com/repos/'+repo+'/releases/latest',{headers:{Accept:'application/vnd.github+json','User-Agent':'JSampp-Workspace'},signal:AbortSignal.timeout(15000),redirect:'error'});if(!response.ok)throw Error('GitHub HTTP '+response.status);const r=await response.json();if(r.draft||r.prerelease||!version(r.tag_name))throw Error('Invalid stable release metadata');return {current,latest:r.tag_name,available:newer(r.tag_name,current),configured:true};}
module.exports={newer,releaseStatus};
