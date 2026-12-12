import ModelCompare from '@/components/admin/ModelCompare';

export const metadata = {
  title: 'NovaIA Comparer — Nova Studio',
};

export default function NovaiaComparePage() {
  return (
    <div>
      <div className="mb-7">
        <h1 className="text-xl font-semibold">Comparer deux versions</h1>
        <p className="mt-1 text-sm text-muted">
          Même question aux deux adaptateurs du modèle, côte à côte. Une comparaison utilise un appel GPU du Space (quota ZeroGPU).
        </p>
      </div>
      <ModelCompare />
    </div>
  );
}
