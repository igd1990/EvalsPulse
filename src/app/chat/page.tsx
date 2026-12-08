import { ChatApp } from "@/components/ChatApp";
import { kbStats } from "@/lib/kb/ingest";

export const dynamic = "force-dynamic";

export default async function ChatPage() {
  let documents = 0;
  let chunks = 0;
  try {
    const stats = await kbStats();
    documents = stats.documents;
    chunks = stats.chunks;
  } catch {
    // DB may not be migrated yet
  }

  return (
    <ChatApp initialDocCount={documents} initialChunkCount={chunks} />
  );
}
