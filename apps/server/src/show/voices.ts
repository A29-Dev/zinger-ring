/** The MC and the improv cast. Voice ids are ElevenLabs premade voices; override the MC with MC_VOICE_ID. */
export const MC = {
  name: process.env.MC_NAME ?? 'Rex Rizzo',
  voiceId: process.env.MC_VOICE_ID ?? 'IKne3meq5aSn9XLyUdCD',
};

export const CAST = {
  husky_trickster: { voiceId: 'N2lVS1w4EtoT3dr4eOWO', desc: 'husky, sly American man, a con artist energy' },
  sassy_girl: { voiceId: 'FGY2WhTYpPnrIDTdsKH5', desc: 'young, quirky, sassy American woman' },
  rough_warrior: { voiceId: 'SOYHLrjzK2X1ezoPC6cr', desc: 'rough, fierce young American man, shouty' },
  old_timer: { voiceId: 'pqHfZKP75CvOlQylNhV4', desc: 'old, crisp American grandpa' },
  sweetheart: { voiceId: 'cgSgspJ2msm6clMCkdW9', desc: 'bright, cute, bubbly young woman' },
  posh_storyteller: { voiceId: 'JBFqnCBsd6RMkjVDRZzb', desc: 'warm, middle-aged British storyteller' },
  newsreader: { voiceId: 'onwK4e9ZLuTAKqWW03F9', desc: 'formal British broadcaster, very proper' },
  diva: { voiceId: 'pFZP5JQG7iQjIQuC4Bku', desc: 'velvety, dramatic British actress' },
  tough_boss: { voiceId: 'pNInz6obpgDQGcFmaJgB', desc: 'dominant, firm American man' },
  influencer: { voiceId: 'TX3LPaxmHKxFdv7VOQHJ', desc: 'hyped young social-media creator' },
  chirpy_host: { voiceId: 'XrExE9yKIg1WjnnlVkGX', desc: 'upbeat, professional American woman' },
  chill_dude: { voiceId: 'bIHbv24MWmeRgasZH58o', desc: 'relaxed, chill young American guy' },
} as const;
export type CastKey = keyof typeof CAST;
export const CAST_KEYS = Object.keys(CAST) as [CastKey, ...CastKey[]];

/** Fast model for lines written on the spot; rich (expressive, audio tags) for things made ahead. */
export const TTS_FAST = process.env.MC_TTS_FAST ?? 'eleven_flash_v2_5';
export const TTS_RICH = process.env.MC_TTS_RICH ?? 'eleven_v3';
