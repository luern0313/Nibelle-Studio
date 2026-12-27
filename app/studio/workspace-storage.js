"use strict";
const StudioWorkspace=(()=>{
  const page=location.pathname;
  let database;
  function connect(){
    if(database)return database;
    const opening=new Promise((resolve,reject)=>{
      const request=indexedDB.open("nibelle-studio",1);
      request.onupgradeneeded=()=>request.result.createObjectStore("workspace");
      request.onsuccess=()=>{
        const db=request.result;
        if(database!==opening){db.close();return;} // A previously blocked request can still succeed.
        const forget=()=>{if(database===opening)database=null;};
        db.onversionchange=()=>{db.close();forget();};
        db.onclose=forget;
        resolve(db);
      };
      request.onerror=()=>reject(request.error);
      request.onblocked=()=>reject(new Error("工作区数据库被其他页面占用"));
    });
    database=opening;
    opening.catch(()=>{if(database===opening)database=null;});
    return opening;
  }
  async function transact(mode,action){
    const db=await connect();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction("workspace",mode);
      tx.onabort=()=>reject(tx.error??new Error("工作区写入已取消"));
      try{
        const request=action(tx.objectStore("workspace"));
        tx.oncomplete=()=>resolve(request?.result);
      }catch(error){tx.abort();reject(error)}
    });
  }
  async function load(){
    const range=IDBKeyRange.bound([page,""],[page,"\uffff"]);
    const records=await transact("readonly",store=>store.getAll(range));
    const tabs=records.filter(record=>record.id).sort((a,b)=>a.openedAt-b.openedAt||a.id.localeCompare(b.id));
    return {tabs,activeId:records.find(record=>!record.id)?.activeId};
  }
  function save({tabs=[],removeId,activeId,exampleUpdate}){
    return transact("readwrite",store=>{
      for(const tab of tabs){
        const key=[page,tab.id];
        try{store.put(tab,key)}
        catch(error){
          if(error.name!=="DataCloneError"||!tab.handle)throw error;
          store.put({...tab,handle:null},key);
        }
      }
      if(exampleUpdate){
        // An update owns only the drawing. Keep the stored reference, even if another page changed it.
        const {id,source,bytes,example}=exampleUpdate,key=[page,id],read=store.get(key);
        read.onsuccess=()=>{
          if(read.result)store.put({...read.result,source,bytes,example},key);
        };
      }
      if(removeId!==undefined)store.delete([page,removeId]);
      if(activeId!==undefined)store.put({activeId},[page,""]);
    });
  }
  return {load,save};
})();
