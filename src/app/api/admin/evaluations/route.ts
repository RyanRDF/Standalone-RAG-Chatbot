import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import pool from '@/core/db';
import { answerChatV1 } from '@/core/chat-v1';
import { requirePermission } from '@/server/auth';

const CaseSchema = z.object({
  question: z.string().trim().min(1).max(4000), locale: z.enum(['id','en']).optional(),
  shouldAnswer: z.boolean().optional(), expectedCitation: z.string().trim().max(255).optional(), expectsImage: z.boolean().optional(),
});
const SaveSchema = z.object({ action:z.literal('save'), name:z.string().trim().min(1).max(160), cases:z.array(CaseSchema).min(1).max(50) });

export async function GET(request:NextRequest){const access=await requirePermission(request,'view');if(access.denied)return access.denied;const sets=await pool.query(`SELECT id,name,cases,created_at,updated_at FROM evaluation_sets ORDER BY updated_at DESC`);const runs=await pool.query(`SELECT er.id,er.evaluation_set_id,es.name,er.results,er.created_at FROM evaluation_runs er JOIN evaluation_sets es ON es.id=er.evaluation_set_id ORDER BY er.created_at DESC LIMIT 20`);return NextResponse.json({sets:sets.rows,runs:runs.rows})}

export async function POST(request:NextRequest){
 const body=await request.json().catch(()=>null);const permission=body?.action==='run'||body?.action==='playground'?'publish':'edit';const access=await requirePermission(request,permission);if(access.denied)return access.denied;
 if(body?.action==='playground'){
  const parsed=CaseSchema.safeParse(body.case);if(!parsed.success)return NextResponse.json({error:'A valid evaluation case is required.'},{status:400});
  const started=Date.now();const response=await answerChatV1({message:parsed.data.question,locale:parsed.data.locale,apiClientId:null,ephemeral:true});return NextResponse.json({result:evaluate(parsed.data,response,Date.now()-started),response});
 }
 const saved=SaveSchema.safeParse(body);if(saved.success){const {rows}=await pool.query(`INSERT INTO evaluation_sets(name,cases) VALUES($1,$2::jsonb) RETURNING id`,[saved.data.name,JSON.stringify(saved.data.cases)]);return NextResponse.json({id:rows[0].id},{status:201})}
 if(body?.action==='run'&&typeof body.id==='string'){
  const {rows}=await pool.query<{name:string;cases:z.infer<typeof CaseSchema>[]}>(`SELECT name,cases FROM evaluation_sets WHERE id=$1`,[body.id]);if(!rows[0])return NextResponse.json({error:'Evaluation set not found.'},{status:404});
  const results=[];for(const testCase of rows[0].cases){const started=Date.now();try{const response=await answerChatV1({message:testCase.question,locale:testCase.locale,apiClientId:null,ephemeral:true});results.push(evaluate(testCase,response,Date.now()-started))}catch(error){results.push({question:testCase.question,passed:false,error:error instanceof Error?error.message:'Evaluation failed',latencyMs:Date.now()-started})}}
  const passed=results.filter(result=>result.passed).length;const payload={summary:{total:results.length,passed,passRate:results.length?passed/results.length:0,averageLatencyMs:Math.round(results.reduce((sum,r)=>sum+r.latencyMs,0)/Math.max(1,results.length))},cases:results};const run=await pool.query<{id:string}>(`INSERT INTO evaluation_runs(evaluation_set_id,results) VALUES($1,$2::jsonb) RETURNING id`,[body.id,JSON.stringify(payload)]);return NextResponse.json({id:run.rows[0].id,results:payload})
 }
 return NextResponse.json({error:'Unknown evaluation action.'},{status:400});
}

function evaluate(testCase:z.infer<typeof CaseSchema>,response:Awaited<ReturnType<typeof answerChatV1>>,latencyMs:number){const answered=response.finishReason==='stop'||response.finishReason==='cache';const citationMatch=!testCase.expectedCitation||response.citations.some(c=>c.title.toLowerCase().includes(testCase.expectedCitation!.toLowerCase()));const imageMatch=testCase.expectsImage===undefined||response.media.some(m=>m.type==='image')===testCase.expectsImage;const answerMatch=testCase.shouldAnswer===undefined||answered===testCase.shouldAnswer;return{question:testCase.question,passed:answerMatch&&citationMatch&&imageMatch,answered,finishReason:response.finishReason,citationCount:response.citations.length,imageCount:response.media.filter(m=>m.type==='image').length,latencyMs,checks:{answerMatch,citationMatch,imageMatch}}}
