import AmbientForestAudio from './components/AmbientForestAudio';

export const metadata = {
  robots: {
    index: false,
    follow: false,
  },
};

export default function XmlPipelineLayout({ children }) {
  return (
    <>
      <AmbientForestAudio />
      {children}
    </>
  );
}
