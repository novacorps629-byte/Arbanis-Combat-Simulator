// The spell lists of the fairer subclass tests (balance-fair.js; Allen, 30 December 2026). Everyone of a class picks from
// the same list in the same order, whatever their subclass, so that a test compares subclasses and not spell lists. A
// subclass's own spells come on top, and whoever has one that way takes the next from the list.
//
// The first spell that is still free and that the character can cast is taken. Classes that learn a spell or two at each
// level therefore keep some low ones; those that prepare anew take the list from the top, so it mixes the levels.
// Ready-made characters elsewhere don't use these.

export const SPELL_LISTS = {
  bard: [
    'vicious-mockery', 'starry-wisp',
    'power-word-kill', 'power-word-stun', 'prismatic-spray', 'irresistible-dance', 'mass-suggestion', 'hold-monster', 'mass-cure-wounds', 'greater-invisibility', 'confusion',
    'hypnotic-pattern', 'mass-healing-word', 'slow', 'fear', 'shatter', 'hold-person', 'healing-word', 'dissonant-whispers', 'faerie-fire', 'bane', 'cure-wounds', 'thunderwave', 'hideous-laughter', 'heat-metal',
  ],
  cleric: [
    'sacred-flame', 'spare-the-dying', 'resistance',
    'spirit-guardians', 'bless', 'healing-word', 'spiritual-weapon', 'mass-healing-word', 'guiding-bolt', 'hold-person', 'cure-wounds', 'aid',
    'banishment', 'mass-cure-wounds', 'flame-strike', 'heal', 'harm', 'insect-plague', 'fire-storm', 'sunburst', 'mass-heal',
    'inflict-wounds', 'shield-of-faith', 'bane', 'command', 'dispel-magic', 'bestow-curse', 'blade-barrier', 'sunbeam', 'holy-aura',
  ],
  druid: [
    'starry-wisp', 'produce-flame', 'shillelagh',
    'moonbeam', 'healing-word', 'entangle', 'faerie-fire', 'cure-wounds', 'spike-growth', 'call-lightning', 'conjure-animals', 'sleet-storm', 'ice-storm', 'conjure-woodland-beings',
    'cone-of-cold', 'mass-cure-wounds', 'insect-plague', 'heal', 'fire-storm', 'sunburst', 'polymorph', 'confusion', 'wall-of-fire', 'blight', 'storm-of-vengeance',
    'hold-person', 'thunderwave', 'ice-knife', 'flaming-sphere', 'aid',
  ],
  paladin: [
    'divine-smite', 'bless', 'cure-wounds', 'searing-smite', 'shield-of-faith', 'aid', 'magic-weapon', 'shining-smite', 'heroism',
    'banishment', 'aura-of-life', 'dispel-magic', 'revivify', 'divine-favor', 'command', 'death-ward', 'lesser-restoration', 'warding-bond',
  ],
  ranger: [
    'hunters-mark', 'cure-wounds', 'entangle', 'ensnaring-strike', 'spike-growth', 'aid', 'conjure-animals', 'conjure-woodland-beings', 'magic-weapon', 'goodberry',
    'silence', 'protection-from-energy', 'stoneskin', 'fog-cloud', 'longstrider', 'barkskin', 'lesser-restoration', 'pass-without-trace',
  ],
  sorcerer: [
    'fire-bolt', 'ray-of-frost', 'sorcerous-burst', 'shocking-grasp', 'chill-touch',
    'meteor-swarm', 'sunburst', 'finger-of-death', 'delayed-blast-fireball', 'chain-lightning', 'disintegrate', 'hold-monster', 'cone-of-cold', 'banishment', 'greater-invisibility',
    'fireball', 'counterspell', 'hypnotic-pattern', 'slow', 'shatter', 'web', 'scorching-ray', 'hold-person', 'magic-missile', 'shield', 'mage-armor', 'sleep', 'burning-hands', 'misty-step',
  ],
  warlock: [
    'eldritch-blast', 'poison-spray', 'chill-touch',
    'power-word-kill', 'power-word-stun', 'finger-of-death', 'circle-of-death', 'hold-monster', 'banishment', 'blight', 'hypnotic-pattern', 'counterspell', 'fear', 'hold-person', 'misty-step', 'mind-spike',
    'hex', 'hellish-rebuke', 'hideous-laughter', 'bane', 'mirror-image', 'suggestion', 'vampiric-touch',
  ],
  wizard: [
    'fire-bolt', 'ray-of-frost', 'shocking-grasp', 'chill-touch', 'acid-splash',
    'fireball', 'shield', 'mage-armor', 'magic-missile', 'shatter', 'web', 'counterspell', 'hypnotic-pattern', 'hold-monster', 'cone-of-cold', 'banishment', 'chain-lightning', 'disintegrate',
    'finger-of-death', 'delayed-blast-fireball', 'sunburst', 'meteor-swarm', 'scorching-ray', 'sleep', 'slow', 'greater-invisibility', 'hold-person', 'black-tentacles', 'misty-step',
    'burning-hands', 'ray-of-sickness', 'grease', 'circle-of-death', 'blight', 'wall-of-fire', 'power-word-stun', 'power-word-kill',
  ],
  witch: [
    'poison-spray', 'vicious-mockery', 'chill-touch',
    'witchfire', 'hypnotic-pattern', 'web', 'hold-person', 'faerie-fire', 'dissonant-whispers', 'sleep', 'bane', 'slow', 'banishment', 'confusion', 'hold-monster', 'cloudkill',
    'irresistible-dance', 'mass-suggestion', 'symbol', 'black-tentacles', 'fear', 'greater-invisibility', 'stinking-cloud', 'moonbeam', 'hideous-laughter', 'inflict-wounds', 'entangle', 'command', 'blindness-deafness',
  ],
};
// The same list, so that the two versions of the class differ only in their rules.
SPELL_LISTS['witch-2'] = SPELL_LISTS.witch;
