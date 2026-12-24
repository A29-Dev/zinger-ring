/** The MC and the improv cast. Voice ids are ElevenLabs premade voices; override the MC with MC_VOICE_ID. */
export const MC = {
  name: process.env.MC_NAME ?? 'Rex Rizzo',
  voiceId: process.env.MC_VOICE_ID ?? 'IKne3meq5aSn9XLyUdCD',
};

const MEMBERS = {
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
  smooth_operator: { voiceId: 'CwhRBWXzGAHq8TQ4Fs17', desc: 'laid-back, resonant American man who thinks he is very charming' },
  calm_robot: { voiceId: 'SAz9YHcvj6GT2YYXdXww', desc: 'flat, emotionless robot or phone menu', tag: 'robotic monotone' },
  therapist: { voiceId: 'EXAVITQu4vr4xnSDxMaL', desc: 'soothing, reassuring young American woman, meditation-app calm' },
  schoolteacher: { voiceId: 'Xb7hH8MSUJpSbSDYk0k2', desc: 'crisp, disappointed British schoolteacher' },
  salesman: { voiceId: 'cjVigY5qzO86Huf0OWal', desc: 'slick American salesman, far too trustworthy' },
  regular_guy: { voiceId: 'iP95p4xoKVk53GoZ742B', desc: 'tired, ordinary American dad' },
  movie_trailer: { voiceId: 'nPczCjzI2devNBz1zQrb', desc: 'deep, epic movie-trailer announcer', tag: 'dramatic' },
  receptionist: { voiceId: 'hpp4J3VqNfWAUOO0d1Us', desc: 'polished corporate American woman delivering terrible news politely' },
  pirate: { voiceId: 'N2lVS1w4EtoT3dr4eOWO', desc: 'salty old pirate', tag: 'strong pirate accent' },
  vampire: { voiceId: 'JBFqnCBsd6RMkjVDRZzb', desc: 'ancient, theatrical vampire', tag: 'strong Transylvanian accent' },
  witch: { voiceId: 'pFZP5JQG7iQjIQuC4Bku', desc: 'cackling old witch', tag: 'cackling witch voice' },
  french_lover: { voiceId: 'CwhRBWXzGAHq8TQ4Fs17', desc: 'overly romantic Frenchman', tag: 'strong French accent' },
  cowboy: { voiceId: 'pqHfZKP75CvOlQylNhV4', desc: 'weathered old cowboy', tag: 'strong Southern American accent' },
  creep: { voiceId: 'N2lVS1w4EtoT3dr4eOWO', desc: 'someone whispering from inside your wardrobe', tag: 'whispers' },
  drill_sergeant: { voiceId: 'pNInz6obpgDQGcFmaJgB', desc: 'drill sergeant who only shouts', tag: 'shouting' },
  sobbing_wreck: { voiceId: 'FGY2WhTYpPnrIDTdsKH5', desc: 'woman crying her way through every sentence', tag: 'sobbing' },
  italian_nonna: { voiceId: 'XrExE9yKIg1WjnnlVkGX', desc: 'dramatic Italian grandmother', tag: 'strong Italian accent' },
  mad_scientist: { voiceId: 'SOYHLrjzK2X1ezoPC6cr', desc: 'manic German scientist', tag: 'strong German accent' },
  stoner_surfer: { voiceId: 'bIHbv24MWmeRgasZH58o', desc: 'very slow surfer dude', tag: 'slow and dreamy' },
};
/** One base voice can play several characters: `tag` is a standing direction for the expressive model. */
export interface CastMember {
  voiceId: string;
  desc: string;
  tag?: string;
}
export type CastKey = keyof typeof MEMBERS;
export const CAST: Record<CastKey, CastMember> = MEMBERS;
export const CAST_KEYS = Object.keys(MEMBERS) as [CastKey, ...CastKey[]];

/** A line as this character should perform it (expressive model only). */
export const inCharacter = (c: CastMember, text: string) => (c.tag ? `[${c.tag}] ${text}` : text);

/** Fast model for lines written on the spot; rich (expressive, audio tags) for things made ahead. */
export const TTS_FAST = process.env.MC_TTS_FAST ?? 'eleven_flash_v2_5';
export const TTS_RICH = process.env.MC_TTS_RICH ?? 'eleven_v3';
