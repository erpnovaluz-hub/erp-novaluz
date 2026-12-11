import Link from "next/link";
import FichaCampo from "@/components/os/FichaCampo";

// Ficha de campo do colaborador (só gerência, herda a rota /os/mapa).
export default async function FichaCampoPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <Link href="/os/mapa" className="text-sm text-brand-600 hover:underline">← Mapa da equipe</Link>
      <FichaCampo id={params.id} />
    </div>
  );
}
