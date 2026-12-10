import FichaEpi from "@/components/epi/FichaEpi";

export default async function FichaEpiPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  return <FichaEpi id={params.id} />;
}
