import { createClient } from '@/lib/supabase/server';
import { handleAutomationRequest } from '@/lib/automation-bridge';

// Server-only; do not add this route to the public/guest tool list.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return handleAutomationRequest(request,{
    env:process.env,
    verifyUser:async req=>{
      const supabase=await createClient();
      const token=req.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
      const {data:{user},error}=await supabase.auth.getUser(token);
      return error?null:user;
    },
  });
}

