import {
  cardEquals,
  createDeck,
  isHigherBid,
  isLegalPlay,
  trickWinner,
  RANK_ORDER,
  RANKS,
  SUITS,
  type Bid,
  type Card,
  type GameState,
  type PlayerView,
  type SeatIndex,
  type Trick,
  type Trump,
} from '@sgb/shared';

interface SuitAnalysis {
  suit: Trump;
  points: number;
  length: number;
  strength: 'weak' | 'medium' | 'strong';
}

// Enhanced point count with suit strength penalty
function countPoints(hand: Card[]): number {
  const pointMap: Record<string, number> = { A: 4, K: 3, Q: 2, J: 1 };
  let points = hand.reduce((sum, card) => sum + (pointMap[card.rank] || 0), 0);

  const suitCounts = { S: 0, H: 0, D: 0, C: 0 };
  const suitPoints = { S: 0, H: 0, D: 0, C: 0 };
  for (const card of hand) {
    const suit = card.suit as Exclude<Trump, 'NT'>;
    suitCounts[suit]++;
    suitPoints[suit] += pointMap[card.rank] || 0;
  }

  // Distribution bonus: +1 per long suit (5+ cards)
  for (const count of Object.values(suitCounts)) {
    if (count >= 5) points += 1;
  }

  // Penalty for weak suits: -1 if <3 cards and no honors
  for (const suit of ['S', 'H', 'D', 'C']) {
    const s = suit as Exclude<Trump, 'NT'>;
    if (suitCounts[s] < 3 && suitPoints[s] <= 1) {
      points -= 1; // Penalty for unprotected weak suit
    }
  }

  return Math.max(0, points);
}

// Analyze all suits for best bidding suit
function analyzeSuits(hand: Card[]): SuitAnalysis[] {
  const pointMap: Record<string, number> = { A: 4, K: 3, Q: 2, J: 1 };
  const suitData: Record<string, { points: number; length: number }> = {};

  for (const suit of SUITS) {
    suitData[suit] = { points: 0, length: 0 };
  }

  for (const card of hand) {
    suitData[card.suit].points += pointMap[card.rank] || 0;
    suitData[card.suit].length++;
  }

  return Object.entries(suitData)
    .map(([suit, { points, length }]) => {
      const strength: 'weak' | 'medium' | 'strong' = points >= 3 && length >= 4 ? 'strong' : points >= 1 && length >= 3 ? 'medium' : 'weak';
      return {
        suit: suit as Trump,
        points,
        length,
        strength,
      };
    })
    .sort((a, b) => {
      // Prefer strong suits with 4+ cards and 3+ points
      if (a.strength !== b.strength) return (a.strength === 'strong' ? -1 : 1);
      return b.points - a.points || b.length - a.length;
    });
}

function bestSuit(hand: Card[]): Trump {
  const suits = analyzeSuits(hand);
  return suits[0].suit;
}

export function botBid(view: PlayerView, difficulty: 'random' | 'smart' = 'smart'): Bid | 'pass' {
  const hand = view.myHand;
  const points = countPoints(hand);

  // Sliding scale: smoother bidding thresholds
  function calculateBidLevel(pts: number): Bid['level'] | null {
    if (pts >= 20) return 3;
    if (pts >= 17) return 2;
    if (pts >= 13) return 1;
    return null;
  }

  const myBidLevel = calculateBidLevel(points);

  if (!myBidLevel) return 'pass';
  const candidate = { level: myBidLevel, trump: bestSuit(hand) };
  return isHigherBid(candidate, view.highestBid?.bid) ? candidate : 'pass';
}

export function botCallPartner(view: PlayerView, difficulty: 'random' | 'smart' = 'smart'): Card {
  const available = createDeck().filter(card => !view.myHand.some(held => cardEquals(held, card)));
  if (difficulty === 'random') {
    const pool = available.filter(card => RANK_ORDER[card.rank] <= RANK_ORDER.Q);
    return pool[Math.floor(Math.random() * pool.length)];
  }

  const trump = view.highestBid?.bid.trump;
  if (!trump) throw new Error('A partner call needs a winning bid');
  // Stable sort breaks equal ranks in deck suit order.
  available.sort((a, b) => RANK_ORDER[b.rank] - RANK_ORDER[a.rank]);
  const trumpHonor = available.find(card => card.suit === trump && RANK_ORDER[card.rank] >= RANK_ORDER.Q);
  return trumpHonor ?? available.find(card => card.suit !== trump)!;
}

export function botPlay(
  view: PlayerView,
  hand: Card[],
  difficulty: 'random' | 'smart' = 'smart'
): Card {
  try {
    const legal = hand.filter((c) => isLegalPlay(hand, c, view.currentTrick, view.contract?.trump, view.trumpBroken));

    if (legal.length === 0) {
      throw new Error(`No legal plays found for seat ${view.seat}`);
    }

    if (difficulty === 'random' || legal.length === 1) {
      return legal[Math.floor(Math.random() * legal.length)];
    }

    // Smart play logic
    const trick = view.currentTrick;
    const contract = view.contract;
    const teammate = knownTeammate(view, hand);
    const played = getPlayedCards(view);
    if (!trick || trick.cards.length === 0) {
      return selectOpeningLead(legal, view, hand, getShownOuts(view), played, teammate);
    }

    const trump = contract?.trump ?? 'NT';
    const winner = trickWinner(trick, trump);
    const ledSuit = trick.cards[0].card.suit;
    // Following suit is already enforced. On a discard, save trumps if possible.
    legal.sort((a, b) => Number(a.suit === trump) - Number(b.suit === trump)
      || RANK_ORDER[a.rank] - RANK_ORDER[b.rank]);
    if (winner === teammate) return legal[0];

    const following = legal[0].suit === ledSuit;
    const winningCard = trick.cards.find(play => play.seat === winner)!.card;
    if (following && trick.cards.length === 1 && !['A', 'K'].includes(winningCard.rank)) {
      return legal[0];
    }

    const winners = legal.filter(card =>
      trickWinner({ ...trick, cards: [...trick.cards, { seat: view.seat, card }] }, trump) === view.seat);
    // With one player still to act, a winning king can draw out the ace.
    if (following && trick.cards.length === 2 && !played.has(`A${ledSuit}`)
        && !hand.some(card => card.suit === ledSuit && card.rank === 'A')) {
      const king = winners.find(card => card.rank === 'K');
      if (king) return king;
    }
    return winners[0] ?? legal[0];
  } catch (error) {
    const legal = hand.filter((c) => isLegalPlay(hand, c, view.currentTrick, view.contract?.trump, view.trumpBroken));
    if (legal.length > 0) {
      return legal[0];
    }
    throw new Error(`Bot move failed: unable to find legal play for seat ${view.seat}`);
  }
}

// Get all cards that have been played so far (excluding own hand)
function getPlayedCards(view: PlayerView): Set<string> {
  const played = new Set<string>();
  if (Array.isArray(view.tricks)) {
    for (const trick of view.tricks) {
      for (const { card } of trick.cards) played.add(`${card.rank}${card.suit}`);
    }
  }
  if (view.currentTrick) {
    for (const { card } of view.currentTrick.cards) played.add(`${card.rank}${card.suit}`);
  }
  return played;
}

// Check if a card has already been played
function isPlayed(card: Card, played: Set<string>): boolean {
  return played.has(`${card.rank}${card.suit}`);
}

// Get highest unplayed card of a suit (excluding own hand)
function highestUnplayed(suit: string, hand: Card[], played: Set<string>): Card | undefined {
  for (const rank of RANKS) {
    const card: Card = { suit: suit as any, rank };
    if (!played.has(`${rank}${suit}`) && !hand.some(h => h.suit === card.suit && h.rank === card.rank)) {
      return card;
    }
  }
  return undefined;
}

// Track which suits each opponent has shown out of (void)
function getShownOuts(view: PlayerView): Map<SeatIndex, Set<string>> {
  const outs = new Map<SeatIndex, Set<string>>();
  for (let i = 0; i < 4; i++) outs.set(i as SeatIndex, new Set());

  if (!Array.isArray(view.tricks)) return outs;

  for (const trick of view.tricks) {
    if (trick.cards.length <= 1) continue;
    const ledSuit = trick.cards[0].card.suit;
    for (let i = 1; i < trick.cards.length; i++) {
      const { seat, card } = trick.cards[i];
      if (card.suit !== ledSuit) outs.get(seat)?.add(ledSuit);
    }
  }

  if (view.currentTrick && view.currentTrick.cards.length > 1) {
    const ledSuit = view.currentTrick.cards[0].card.suit;
    for (let i = 1; i < view.currentTrick.cards.length; i++) {
      const { seat, card } = view.currentTrick.cards[i];
      if (card.suit !== ledSuit) outs.get(seat)?.add(ledSuit);
    }
  }

  return outs;
}

// The holder knows the declarer is their teammate before the public reveal.
function knownTeammate(view: PlayerView, hand: Card[]): SeatIndex | undefined {
  if (!view.contract) return undefined;
  const { declarer, partnerCard } = view.contract;
  const holder = view.partnerSeatRevealed;
  if (view.seat === declarer) return holder;
  if (holder === undefined) {
    return hand.some(card => cardEquals(card, partnerCard)) ? declarer : undefined;
  }
  if (view.seat === holder) return declarer;
  return ([0, 1, 2, 3] as const).find(seat =>
    seat !== view.seat && seat !== declarer && seat !== holder);
}

// Find declarer's likely weakest suits based on bid and played card history
function declarerWeakSuits(view: PlayerView, played: Set<string>, shownOuts: Map<SeatIndex, Set<string>>): string[] {
  if (!view.contract) return [];
  const declarer = view.contract.declarer;
  const trump = view.contract.trump;
  const suits = SUITS.filter(s => s !== trump);

  // Suits where declarer is known void
  const declarerVoids = shownOuts.get(declarer) || new Set<string>();

  // Rank suits: declarer voids first, then suits where ace is still unplayed (more danger for us)
  return suits.sort((a, b) => {
    const aVoid = declarerVoids.has(a) ? 1 : 0;
    const bVoid = declarerVoids.has(b) ? 1 : 0;
    if (aVoid !== bVoid) return bVoid - aVoid; // voids lead to ruffs, avoid
    // Prefer leading suits where the ace hasn't been played yet (safe lead)
    const aAcePlayed = played.has(`A${a}`);
    const bAcePlayed = played.has(`A${b}`);
    if (aAcePlayed !== bAcePlayed) return (aAcePlayed ? -1 : 1); // prefer suit where ace is played (safer)
    return 0;
  });
}

// Select opening lead card
function selectOpeningLead(legal: Card[], view: PlayerView, hand: Card[], shownOuts: Map<SeatIndex, Set<string>>, played: Set<string>, teammate: SeatIndex | undefined): Card {
  const onDeclarerSide = view.seat === view.contract?.declarer || teammate === view.contract?.declarer;

  if (onDeclarerSide) {
    // Declaring side: lead from suit partner is void in (help partner ruff)
    if (teammate !== undefined) {
      const partnerVoids = shownOuts.get(teammate) || new Set();
      for (const voidSuit of partnerVoids) {
        const voidCards = legal.filter((c) => c.suit === voidSuit);
        if (voidCards.length > 0) {
          voidCards.sort((a, b) => RANK_ORDER[b.rank] - RANK_ORDER[a.rank]);
          return voidCards[0];
        }
      }
    }
  } else {
    // Defending side: lead through declarer's weakness
    const weakSuits = declarerWeakSuits(view, played, shownOuts);
    for (const suit of weakSuits) {
      const suitCards = legal.filter((c) => c.suit === suit);
      if (suitCards.length > 0) {
        // Lead 4th highest (or lowest if fewer than 4 cards)
        suitCards.sort((a, b) => RANK_ORDER[b.rank] - RANK_ORDER[a.rank]);
        const idx = Math.min(3, suitCards.length - 1);
        return suitCards[idx];
      }
    }
  }

  // Lead 4th highest of longest suit
  const suits = analyzeSuits(hand);
  const longest = suits[0];
  const suitCards = legal.filter((c) => c.suit === longest.suit);
  if (suitCards.length > 0) {
    suitCards.sort((a, b) => RANK_ORDER[b.rank] - RANK_ORDER[a.rank]);
    const idx = Math.min(3, suitCards.length - 1);
    return suitCards[idx];
  }

  return legal[0];
}

// Detect which suits the partner is out of (missing) by analyzing tricks
function getPartnerMissingSuits(view: PlayerView): Set<string> {
  const partnerSeat = view.partnerSeatRevealed;
  if (partnerSeat === undefined) return new Set();
  if (!Array.isArray(view.tricks)) return new Set();

  // Look through all tricks to find a suit partner couldn't follow
  for (const trick of view.tricks) {
    if (trick.cards.length === 0) continue;
    const ledSuit = trick.cards[0].card.suit;

    // Find what partner played in this trick
    const partnerCard = trick.cards.find((t) => t.seat === partnerSeat);
    if (partnerCard && partnerCard.card.suit !== ledSuit) {
      // Partner didn't follow the led suit: they're out of it
      return new Set([ledSuit]);
    }
  }

  // Check current trick
  if (view.currentTrick && view.currentTrick.cards.length > 0) {
    const ledSuit = view.currentTrick.cards[0].card.suit;
    const partnerCard = view.currentTrick.cards.find((t) => t.seat === partnerSeat);
    if (partnerCard && partnerCard.card.suit !== ledSuit) {
      return new Set([ledSuit]);
    }
  }

  return new Set();
}

function leadCard(hand: Card[]): Card {
  // Lead highest card
  const sorted = [...hand].sort((a, b) => RANK_ORDER[b.rank] - RANK_ORDER[a.rank]);
  return sorted[0];
}
