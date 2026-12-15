'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft, Box } from 'lucide-react';

export default function Panel3DPage() {
  return (
    <main className="min-h-screen w-full bg-[#fafafa] text-[#18181b] flex flex-col items-center justify-center p-6">
      <div className="max-w-md w-full bg-white border border-slate-200/80 rounded-2xl p-8 shadow-sm text-center space-y-5">
        <div className="w-12 h-12 mx-auto rounded-xl bg-[#18181b]/5 border border-[#18181b]/10 flex items-center justify-center text-[#18181b]">
          <Box size={22} strokeWidth={1.75} />
        </div>

        <h1 className="text-2xl font-semibold tracking-tight text-[#18181b]">
          panel 3d
        </h1>

        <Link
          href="/xml-pipeline/Actualizer_XML_General"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#18181b] text-white text-xs font-medium hover:bg-zinc-800 transition-colors"
        >
          <ArrowLeft size={14} />
          Volver al pipeline
        </Link>
      </div>
    </main>
  );
}
