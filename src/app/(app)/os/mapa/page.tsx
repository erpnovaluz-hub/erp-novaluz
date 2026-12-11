import MapaEquipe from "@/components/os/MapaEquipe";

// Rota restrita à gerência (permissoes.ts + RLS/rpcs equipe_* da migration 0086).
export default function MapaEquipePage() {
  return <MapaEquipe />;
}
