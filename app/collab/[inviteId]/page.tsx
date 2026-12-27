import { WorkspaceCollaborationEntry } from '@/components/workspace/WorkspaceCollaborationEntry';

export const dynamic = 'force-dynamic';

export default async function CollaborationPage({ params }: { params: Promise<{ inviteId: string }> }) {
  return <WorkspaceCollaborationEntry inviteId={(await params).inviteId} />;
}
