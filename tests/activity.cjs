"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const code=fs.readFileSync(require.resolve("../author-metrics.js"),"utf8");
test("Старый сервер и запрет отслеживания не получают запросов статистики",()=>{
 const calls=[],window={},navigator={};
 vm.runInNewContext(code,{window,document:{addEventListener(){}},navigator,localStorage:{getItem(){}},
  fetch:async(url,params)=>calls.push(JSON.parse(params.body))});
 window.DSACardView("p01");window.DSAActivitySupported=false;window.DSAActivityReady();
 window.DSAFileOpen("p01");assert.equal(calls.length,0);
 window.DSAActivitySupported=undefined;window.DSACardView("p02");
 window.DSAActivitySupported=true;window.DSAActivityReady();window.DSACardView("p02");
 assert.deepEqual(calls,[{kind:"card",target:"p02"}]);
 navigator.doNotTrack="1";window.DSAFileOpen("p02");assert.equal(calls.length,1);
 navigator.doNotTrack="0";navigator.globalPrivacyControl=true;window.DSAFileOpen("p02");assert.equal(calls.length,1)
});
