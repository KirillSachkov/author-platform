// Run only inside the isolated controlled bot, alongside its regular update entry point.
import {serveTelegramOperations} from "../apps/telegram/operations.js";
import {existsSync,readFileSync,writeFileSync} from "node:fs";
import {setTimeout as delay} from "node:timers/promises";
import {randomUUID} from "node:crypto";
if (process.env.TELEGRAM_CONFIG_FILE || process.env.TELEGRAM_BOT_ID) throw new Error("Controlled bot required");
const file="/tmp/community-provider.json";
serveTelegramOperations(async (method,body)=>{
  const state=JSON.parse(readFileSync(file,"utf8"));
  const {chat_id:chat,user_id:person}=body;
  if(state.offline || state.offlineChats?.includes(chat))throw new Error("Unavailable");
  if(method==="getChatMember"){
    if(state.trackOutside && person!=="100" && chat===state.deferredApproval && !state.members[chat+":"+person]){
      state.events.push(["outside",chat,person]);writeFileSync(file,JSON.stringify(state));
    }
    if(person==="100")return {status:"administrator",can_invite_users:!state.noAdmin};
    const hold="/tmp/community-observe-hold-"+person;
    if(existsSync(hold)){writeFileSync(hold+".started","started");while(existsSync(hold))await delay(30);}
    const status=state.members[chat+":"+person]??"left";
    const memberHold="/tmp/community-member-hold-"+person;
    if(status==="member" && existsSync(memberHold)){
      writeFileSync(memberHold+".started","started");
      while(existsSync(memberHold))await delay(30);
    }
    return {status};
  }
  if(method==="declineChatJoinRequest" && state.pendingManual?.[chat]===person)delete state.pendingManual[chat];
  if(method==="createChatInviteLink"){
    if(body.creates_join_request!==true)throw new Error("Join request required");
    return {invite_link:"https://t.me/+"+randomUUID()};
  }
  if(method==="approveChatJoinRequest" && state.manualApprovalRace===chat){
    state.members[chat+":"+person]="member";state.events.push(["missing",chat,person]);
    writeFileSync(file,JSON.stringify(state));return false;
  }
  if(method==="approveChatJoinRequest" && state.failApproval){
    state.events.push(["unavailable",chat,person]);writeFileSync(file,JSON.stringify(state));throw new Error("Approval unavailable");
  }
  if(method==="approveChatJoinRequest" && state.deferredApproval===chat){
    state.events.push(["dispatch",chat,person]);writeFileSync(file,JSON.stringify(state));
    const pending=setInterval(()=>{
      const raw=readFileSync(file,"utf8");if(!raw)return;
      const latest=JSON.parse(raw);
      if(!latest.applyDeferred)return;
      clearInterval(pending);latest.members[chat+":"+person]="member";
      latest.events.push(["lateMember",chat,person]);writeFileSync(file,JSON.stringify(latest));
    },100);
    throw new Error("Unknown approval outcome");
  }
  if(method==="unbanChatMember" && state.failRemoval){
    state.events.push(["removalUnavailable",chat,person]);writeFileSync(file,JSON.stringify(state));throw new Error("Removal unavailable");
  }
  if(method==="approveChatJoinRequest")state.members[chat+":"+person]="member";
  else if(method==="unbanChatMember")state.members[chat+":"+person]="left";
  else if(method!=="declineChatJoinRequest")throw new Error("Unexpected method");
  state.events.push([method,chat,person]);
  writeFileSync(file,JSON.stringify(state));
  if(method==="approveChatJoinRequest" && state.loseApprovalReply===chat)throw new Error("Lost approval acknowledgement");
  return true;
},"100",new Set(["-1003800","-1003801","-1003802"]),async ({id})=>{
  const hold="/tmp/funnel-relay-hold-"+id;
  writeFileSync("/tmp/funnel-relay-started-"+id,"started");
  while(existsSync(hold)) await delay(50);
  return "delivered";
});
