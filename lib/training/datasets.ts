// lib/training/datasets.ts
//
// Liste des datasets d'entraînement autorisés. Source unique de vérité :
// utilisée par la route /api/admin/training/create (validation côté serveur)
// et par la page NovaIA Training (liste déroulante). Aucun secret ici.
//
// Pour ajouter un dataset : 1) ajouter le fichier .jsonl au dataset Kaggle
// 'new-good', 2) l'ajouter ici, 3) l'ajouter à la contrainte SQL
// training_jobs_dataset_allowed.

export const TRAINING_DATASETS = [
  {
    id: 'novaia_qa_5000_v3.jsonl',
    label: 'novaia_qa_5000_v3 — personnalité NovaIA (4 597 exemples)',
  },
  {
    id: 'novaia_mix_v1.jsonl',
    label: 'novaia_mix_v1 — personnalité + Wikipedia (12 597 exemples)',
  },
  {
    id: 'novaia_v2_qwen3.jsonl',
    label: 'NovaIA v2 — Qwen3-8B : mémoire de conversation + raisonnement (script v2)',
  },
  {
    id: 'novaia_v3_qwen3.jsonl',
    label: 'NovaIA v3 — Qwen3-8B : fiabilité + raisonnement + style + FR/EN, avec reprise (script v3)',
  },
  {
    id: 'novaia_v4_qwen3.jsonl',
    label: 'NovaIA v4 — Qwen3-8B : v3 + créatif (blagues, histoires, poèmes, traductions naturelles), avec reprise (script v4)',
  },
] as const;

// Entraînement v2 : autre modèle (Qwen3-8B), autre script (kaggle-scripts/train_novaia_v2.py).
// Il lit ses fichiers (perso_train.jsonl, questions_v3.jsonl, logique_distille.jsonl) dans le dataset Kaggle 'new-good',
// et dépose l'adaptateur dans {lora_repo}/v2-qwen3/ : il ne touche jamais à nova-lora/ ni aux checkpoints de l'ancien run.
export const V2_DATASET_ID = 'novaia_v2_qwen3.jsonl';

// Entraînement v3 : même modèle et mêmes fichiers Kaggle que la v2, script kaggle-scripts/train_novaia_v3.py,
// adaptateur déposé dans {lora_repo}/v3-qwen3/ (jamais dans v2-qwen3/ ni nova-lora/). Reprise automatique (pas de choix de checkpoint).
export const V3_DATASET_ID = 'novaia_v3_qwen3.jsonl';

// Entraînement v4 : la v3 + une étape « créatif » et un examen créatif. Script kaggle-scripts/train_novaia_v4.py,
// adaptateur déposé dans {lora_repo}/v4-qwen3/ (v2-qwen3/ et v3-qwen3/ restent intacts). Même mécanisme de reprise que la v3.
export const V4_DATASET_ID = 'novaia_v4_qwen3.jsonl';
export const isQwen3Dataset = (id: unknown): boolean => id === V2_DATASET_ID || id === V3_DATASET_ID || id === V4_DATASET_ID;
/** v3 et v4 : le script retrouve tout seul son point de reprise sur Hugging Face (pas de checkpoint à choisir). */
export const isAutoResumeDataset = (id: unknown): boolean => id === V3_DATASET_ID || id === V4_DATASET_ID;
/** Dossier de l'adaptateur dans le dépôt Hugging Face, selon le jeu. */
export const loraFolderOf = (id: unknown): string | null =>
  id === V4_DATASET_ID ? 'v4-qwen3' : id === V3_DATASET_ID ? 'v3-qwen3' : id === V2_DATASET_ID ? 'v2-qwen3' : null;

export type TrainingDatasetId = (typeof TRAINING_DATASETS)[number]['id'];

export const DEFAULT_DATASET: TrainingDatasetId = 'novaia_qa_5000_v3.jsonl';

export function isAllowedDataset(value: unknown): value is TrainingDatasetId {
  return typeof value === 'string' && TRAINING_DATASETS.some((d) => d.id === value);
}
