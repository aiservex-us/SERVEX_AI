'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getCurrentUser } from '../lib/supabaseClient';
import MenuInicial from './Actualizer_XML_General/page.jsx';

const ENFORCE_AUTH = String(process.env.NEXT_PUBLIC_ENFORCE_AUTH || 'false').toLowerCase() === 'true';

export default function Home() {
  const router = useRouter();
  const [isAuthenticated, setIsAuthenticated] = useState(!ENFORCE_AUTH);
  const [isLoadingAuth, setIsLoadingAuth] = useState(ENFORCE_AUTH);

  useEffect(() => {
    if (!ENFORCE_AUTH) return undefined;
    let isMounted = true;

    const checkAuth = async () => {
      try {
        const user = await getCurrentUser();
        if (!user) {
          router.replace('/login');
        } else if (isMounted) {
          setIsAuthenticated(true);
          setIsLoadingAuth(false);
        }
      } catch (err) {
        console.error('Error verifying user authentication:', err);
        router.replace('/login');
      }
    };

    checkAuth();

    return () => {
      isMounted = false;
    };
  }, [router]);

  if (ENFORCE_AUTH && (isLoadingAuth || !isAuthenticated)) {
    return (
      <div className="w-full h-screen flex flex-col items-center justify-center bg-white text-slate-400 select-none">
        <div className="w-8 h-8 border-2 border-[#18181b]/20 border-t-[#18181b] rounded-full animate-spin mb-3" />
        <span className="text-xs font-medium tracking-wide text-slate-500">Verifying session...</span>
      </div>
    );
  }

  return <MenuInicial />;
}