// Keep the positional PNG entry point on the same native rendering path as the CLI.
const path=require("node:path");
const {launchOptions,runJobs}=require("./cli/renderer.cjs");
async function main(args){
  const [source,output,scaleText="1",pass="all"]=args,scale=Number(scaleText);
  if(!source||!output||args.length>4||!Number.isFinite(scale)||scale<=0||!["all","ink","paint"].includes(pass))throw Error("Usage: node render_png.cjs input.nibsvg output.png [scale] [all|ink|paint]");
  if(path.resolve(source).toLowerCase()===path.resolve(output).toLowerCase())throw Error("Choose a separate PNG output");
  await runJobs([{op:"render",source,out:output,scale,pass}]);
}
if(require.main===module)main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1});
module.exports={launchOptions};
