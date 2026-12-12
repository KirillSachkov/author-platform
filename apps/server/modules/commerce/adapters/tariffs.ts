import type { z } from "zod";
import type { tariffCommand,offerInput } from "../../../../../packages/contracts/commerce.js";
import {transaction} from "./database.js";

export function publishTariff(author:string, command:z.infer<typeof tariffCommand>,input:z.infer<typeof offerInput>){
 return transaction(async c=>{
  const {id,months}=command;
  await c.query("SELECT pg_advisory_xact_lock(117,$1)",[months]);
  const inserted=await c.query("INSERT INTO commerce_offers(id,title,amount,parts) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",[id,input.title,input.amount,JSON.stringify(input.parts)]);
  if(!inserted.rowCount) return !!(await c.query("SELECT FROM commerce_tariffs WHERE offer_id=$1 AND command=$2::jsonb AND author_id=$3",[id,JSON.stringify(command),author])).rowCount;
  await c.query("INSERT INTO commerce_tariffs(offer_id,command,author_id) VALUES($1,$2,$3)",[id,JSON.stringify(command),author]);
  await c.query(`INSERT INTO commerce_retired_tariffs(offer_id)
     SELECT id FROM commerce_offers WHERE id<>$1 AND parts @> $2::jsonb ON CONFLICT DO NOTHING`,[id,JSON.stringify([{kind:"club",months}])]);
  return true;
 });
}
