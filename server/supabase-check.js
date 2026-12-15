import { createSupabaseClient, supabaseConfig } from './supabase.js';

try {
  const config = supabaseConfig();
  if (!config) {
    console.error('Supabase non configuré : définissez SUPABASE_URL et une clé serveur, puis relancez.');
    process.exitCode = 1;
  } else {
    const client = createSupabaseClient(config);
    const [state, backups] = await Promise.all([client.loadState(), client.listBackups(1)]);
    console.log('Supabase : connexion GestiStock vérifiée.');
    console.log(`Instance : ${config.instanceId}`);
    console.log(`État : ${state ? `présent (révision ${state.revision})` : 'vide (première activation)'}`);
    console.log(`Sauvegardes : ${backups.length ? 'au moins une' : 'aucune'}`);
  }
} catch (error) {
  console.error('Supabase :', error.message);
  process.exitCode = 1;
}
