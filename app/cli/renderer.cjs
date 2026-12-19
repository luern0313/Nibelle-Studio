"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {spawn}=require("node:child_process");

function launchOptions(){
  const installed=process.env.NIBELLE_CHROME||[process.env.ProgramFiles,process.env["ProgramFiles(x86)"]]
    .filter(Boolean).map(folder=>path.join(folder,"Google/Chrome/Application/chrome.exe")).find(file=>fs.existsSync(file));
  return {headless:true,...(installed?{executablePath:installed}:{})};
}

async function runJobs(jobs){
  const system={win32:"windows",darwin:"macos",linux:"linux"}[process.platform];
  const arch=system==="windows"?"x64":process.arch;
  const binary=path.join(__dirname,"bin",system+"-"+arch,system==="windows"?"nibelle.exe":"nibelle");
  return new Promise((resolve,reject)=>{
    const child=spawn(binary,["jobs"],{windowsHide:true,stdio:["pipe","pipe","pipe"]});
    const out=[],err=[];
    child.on("error",reject);child.stdin.on("error",reject);
    child.stdout.on("data",b=>out.push(b));child.stderr.on("data",b=>err.push(b));
    child.on("close",code=>{
      const diagnostic=Buffer.concat(err).toString("utf8");
      if(code!==0){reject(Error(diagnostic.trim()||"渲染失败"));return}
      if(diagnostic)process.stderr.write(diagnostic);
      try{resolve(JSON.parse(Buffer.concat(out).toString("utf8")))}catch(e){reject(e)}
    });
    child.stdin.end(JSON.stringify(jobs));
  });
}
module.exports={launchOptions,runJobs};
if(require.main===module){
  runJobs(JSON.parse(fs.readFileSync(0,"utf8"))).then(results=>console.log(JSON.stringify(results)))
    .catch(error=>{console.error(error.message);process.exitCode=1});
}
