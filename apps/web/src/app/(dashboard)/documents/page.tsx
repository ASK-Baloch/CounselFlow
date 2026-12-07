'use client';

import Link from 'next/link';
import { FileText } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { DocumentLibrary } from '@/features/documents/components/DocumentLibrary';
import { UploadPanel } from '@/features/documents/components/UploadPanel';

export default function DocumentsPage() {
  return (
    <div className="mx-auto max-w-[1450px] p-5 lg:p-8">
      <PageHeader
        eyebrow="Document management"
        title="Documents"
        description="Upload contracts to your workspace. Each PDF is processed and indexed for grounded review."
        actions={
          // Plan D13: the sample contract and its mock analysis stay until Phases 3–4.
          <Link href="/documents/demo-contract" className="cf-btn-secondary">
            <FileText size={16} />
            Open sample contract
          </Link>
        }
      />
      <UploadPanel />
      <DocumentLibrary />
    </div>
  );
}
