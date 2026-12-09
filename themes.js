// Montages prêts à l'emploi par thème (fonctionnent sans Internet).
// Versets : Louis Segond 1910 (domaine public).

const today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

export const THEMES = [
  {
    id: 'culte', emoji: '⛪', label: 'Culte',
    tpl: 'recap', title: 'Culte du dimanche', sub: today,
    filter: 'chaud', transition: 'fondu', motion: true, textAnim: 'monte', mood: 'paisible',
    caption: 'Quelle joie de nous retrouver dans la maison du Seigneur ce dimanche ! 🙏\nMerci à chacun d’être venu.\n#culte #église #dimanche #foi',
  },
  {
    id: 'bapteme', emoji: '💧', label: 'Baptême',
    tpl: 'verset', title: 'Romains 6:4',
    sub: 'Nous avons donc été ensevelis avec lui par le baptême en sa mort, afin que, comme Christ est ressuscité des morts par la gloire du Père, de même nous aussi nous marchions en nouveauté de vie.',
    filter: 'lumineux', transition: 'blanc', motion: true, textAnim: 'machine', mood: 'joyeux',
    caption: 'Ils ont dit OUI à Jésus ! 🙌💧\nQuelle joie de célébrer ces baptêmes ensemble.\n#baptême #nouvellevie #jésus #église',
  },
  {
    id: 'louange', emoji: '🙌', label: 'Louange',
    tpl: 'louange', title: 'Moment de louange', sub: 'Louange',
    filter: 'doux', transition: 'fondu', motion: true, textAnim: 'fondu', mood: 'aucune',
    caption: 'Que tout ce qui respire loue l’Éternel ! 🎶\n#louange #adoration #worship #église',
  },
  {
    id: 'predication', emoji: '📖', label: 'Prédication',
    tpl: 'verset', title: 'Psaume 119:105',
    sub: 'Ta parole est une lampe à mes pieds, et une lumière sur mon sentier.',
    filter: 'contraste', transition: 'coupe', motion: false, textAnim: 'machine', mood: 'aucune',
    caption: 'Un message à méditer cette semaine 📖\nRetrouvez la prédication complète sur nos pages.\n#prédication #paroledeDieu #bible #foi',
  },
  {
    id: 'noel', emoji: '🎄', label: 'Noël',
    tpl: 'verset', title: 'Luc 2:11',
    sub: 'C’est qu’aujourd’hui, dans la ville de David, il vous est né un Sauveur, qui est le Christ, le Seigneur.',
    filter: 'chaud', transition: 'fondu', motion: true, textAnim: 'monte', mood: 'noel',
    caption: 'Un Sauveur nous est né ! ✨🎄\nJoyeux Noël de la part de toute l’église.\n#noël #jésus #sauveur #joyeuxnoël',
  },
  {
    id: 'paques', emoji: '✝️', label: 'Pâques',
    tpl: 'verset', title: 'Matthieu 28:6',
    sub: 'Il n’est point ici ; il est ressuscité, comme il l’avait dit.',
    filter: 'lumineux', transition: 'blanc', motion: true, textAnim: 'monte', mood: 'louange',
    caption: 'Il est ressuscité ! ✝️🌅\nJoyeuses Pâques à tous.\n#pâques #ilestressuscité #jésus #église',
  },
  {
    id: 'cene', emoji: '🍞', label: 'Sainte-Cène',
    tpl: 'verset', title: 'Luc 22:19',
    sub: 'Ceci est mon corps, qui est donné pour vous ; faites ceci en mémoire de moi.',
    filter: 'nb', transition: 'fondu', motion: true, textAnim: 'machine', mood: 'solennel',
    caption: 'En mémoire de lui. 🍞🍷\n#saintecène #communion #croix #foi',
  },
  {
    id: 'mariage', emoji: '💍', label: 'Mariage',
    tpl: 'recap', title: 'Félicitations aux mariés !', sub: 'La corde à trois fils ne se rompt pas facilement. (Ecclésiaste 4:12)',
    filter: 'doux', transition: 'fondu', motion: true, textAnim: 'fondu', mood: 'paisible',
    caption: 'Quelle belle union devant Dieu ! 💍🤍\nTous nos vœux de bonheur aux mariés.\n#mariage #mariagechrétien #amour #église',
  },
  {
    id: 'jeunesse', emoji: '🔥', label: 'Jeunesse',
    tpl: 'recap', title: 'Soirée jeunesse 🔥', sub: 'Que personne ne méprise ta jeunesse. (1 Timothée 4:12)',
    filter: 'contraste', transition: 'zoom', motion: false, textAnim: 'monte', mood: 'joyeux',
    caption: 'Une soirée de feu avec les jeunes ! 🔥\nRendez-vous la prochaine fois, amène un ami.\n#jeunesse #jeunes #église #foi',
  },
  {
    id: 'priere', emoji: '🙏', label: 'Prière',
    tpl: 'verset', title: 'Philippiens 4:6',
    sub: 'Ne vous inquiétez de rien ; mais en toute chose faites connaître vos besoins à Dieu par des prières et des supplications, avec des actions de grâces.',
    filter: 'doux', transition: 'fondu', motion: true, textAnim: 'machine', mood: 'paisible',
    caption: 'Prenons le temps de prier ensemble. 🙏\n#prière #foi #église #paix',
  },
  {
    id: 'temoignage', emoji: '💬', label: 'Témoignage',
    tpl: 'simple', title: 'Ce que Dieu a fait dans ma vie', sub: '',
    filter: 'chaud', transition: 'coupe', motion: false, textAnim: 'fondu', mood: 'aucune',
    caption: 'Venez, écoutez, et je raconterai ce qu’il a fait à mon âme. (Psaume 66:16) 💬\n#témoignage #foi #jésus #église',
  },
  {
    id: 'annonce', emoji: '📣', label: 'Événement',
    tpl: 'recap', title: 'Ne manquez pas ça !', sub: 'Date, heure et lieu',
    filter: 'contraste', transition: 'glisse', motion: false, textAnim: 'monte', mood: 'joyeux',
    caption: 'Save the date ! 📣\nInvitez vos amis et votre famille.\n#église #événement #bienvenue',
  },
];

export const FILTERS = {
  aucun:     { label: 'Aucun',     css: 'none' },
  chaud:     { label: 'Chaleureux', css: 'sepia(0.25) saturate(1.25) brightness(1.04)' },
  lumineux:  { label: 'Lumineux',  css: 'brightness(1.12) contrast(1.05) saturate(1.1)' },
  doux:      { label: 'Doux',      css: 'brightness(1.06) contrast(0.88) saturate(0.85)' },
  nb:        { label: 'Noir & blanc', css: 'grayscale(1) contrast(1.15)' },
  contraste: { label: 'Contrasté', css: 'contrast(1.25) saturate(1.3)' },
  vintage:   { label: 'Vintage',   css: 'sepia(0.45) contrast(0.95) brightness(1.02) saturate(0.9)' },
};

export const TRANSITIONS = {
  coupe:  'Coupe nette',
  fondu:  'Fondu noir',
  blanc:  'Fondu blanc',
  zoom:   'Zoom',
  glisse: 'Glissement',
};

export const TEXT_ANIMS = {
  fondu:   'Fondu',
  monte:   'Montée',
  machine: 'Machine à écrire',
};
