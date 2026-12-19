"use client";

import React, { useState, useEffect } from "react";
import Header from "./header";
import Main1 from "./main1";
import TopographyCards from "./TopographyCards";
import Footer from "./footer";
import CardTex from "./textSection";
import DotGrid from "./DotGrid";

const DotGridComp = DotGrid as any;

export default function HomeClient() {
  const [isLoading, setIsLoading] = useState<boolean>(true);

  useEffect(() => {
    const hasSeenAnimation = sessionStorage.getItem("svx_animation_seen");

    const timer = setTimeout(
      () => {
        setIsLoading(false);
        if (!hasSeenAnimation) {
          sessionStorage.setItem("svx_animation_seen", "true");
        }
      },
      hasSeenAnimation ? 0 : 4000
    );

    return () => {
      clearTimeout(timer);
    };
  }, []);

  return (
    <>
      {isLoading && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[1000] bg-white flex items-center justify-center p-4"
        >
          <div className="animate-in fade-in zoom-in duration-1000 max-w-[85%] flex flex-col items-center justify-center">
            <img
              src="/servex_logo.svg"
              alt="Servex Logo"
              className="w-28 sm:w-32 md:w-36 h-auto object-contain transition-all duration-500 opacity-90 animate-pulse"
            />
          </div>
        </div>
      )}

      <div className="min-h-screen w-full bg-[#FFF] relative overflow-x-clip">
        <div className="transition-all duration-1000 ease-in-out opacity-100 blur-0 scale-100">
          <Header />
          <main className="flex flex-col w-full relative">
            {/* Main1 con su propia animación WebGL de Topografía exclusiva */}
            <section className="w-full relative z-10 bg-white">
              <Main1 />
            </section>

            {/* Resto del Home con la animación de fondo DotGrid */}
            <div className="relative w-full">
              <div className="absolute inset-0 z-0 pointer-events-none overflow-hidden">
                <DotGridComp
                  baseColor="#b8bcc8"
                  activeColor="#5b5fc7"
                  shape="circle"
                  dotSize={3}
                  gap={16}
                  proximity={100}
                  strength={1}
                  bounce={0.35}
                  tension={0.7}
                  returnDuration={1.05}
                  shockRadius={320}
                  shockStrength={5}
                  swell={0.8}
                  stretch={0.45}
                  glow={0.6}
                  fade={0}
                  intro={true}
                  className="w-full h-full"
                />
              </div>

              <div className="relative z-10 w-full">
                <section className="w-full">
                  <TopographyCards />
                </section>
                <section className="w-full">
                  <CardTex />
                </section>
                <Footer />
              </div>
            </div>
          </main>
        </div>
      </div>
    </>
  );
}
