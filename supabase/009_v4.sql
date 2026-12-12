-- NovaIA v4 : autorise le nouveau jeu 'novaia_v4_qwen3.jsonl' dans la table des entrainements.
-- À coller dans Supabase > SQL Editor > Run (une seule fois). Sans danger : ne touche à aucune donnée.
alter table public.training_jobs drop constraint if exists training_jobs_dataset_allowed;
alter table public.training_jobs
  add constraint training_jobs_dataset_allowed
  check (dataset in (
    'novaia_qa_5000_v3.jsonl',
    'novaia_mix_v1.jsonl',
    'novaia_v2_qwen3.jsonl',
    'novaia_v3_qwen3.jsonl',
    'novaia_v4_qwen3.jsonl'
  ));
