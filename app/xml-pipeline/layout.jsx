import AmbientForestAudio from './components/AmbientForestAudio';

export default function XmlPipelineLayout({ children }) {
  return (
    <>
      <AmbientForestAudio />
      {children}
    </>
  );
}
