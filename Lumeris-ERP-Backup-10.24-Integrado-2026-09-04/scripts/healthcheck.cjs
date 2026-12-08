"use strict";
const http=require("http");
const port=Number(process.env.PORT||8787);
const req=http.get({host:"127.0.0.1",port,path:"/ready",timeout:5000},res=>{let data="";res.on("data",c=>data+=c);res.on("end",()=>{if(res.statusCode===200){process.exit(0);}console.error(`Healthcheck HTTP ${res.statusCode}: ${data}`);process.exit(1);});});
req.on("timeout",()=>req.destroy(new Error("timeout"))); req.on("error",e=>{console.error(e.message);process.exit(1);});
