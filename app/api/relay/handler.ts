import { gatewayRelayPath, relayGateway, relayWorker, RELAY_WORKER_PATH } from '@/lib/ai-relay';

export async function POST(request:Request){
  const path=new URL(request.url).pathname;
  if(path===RELAY_WORKER_PATH)return relayWorker(request);
  if(gatewayRelayPath(path))return relayGateway(request);
  return new Response(null,{status:404,headers:{'Cache-Control':'private, no-store'}});
}