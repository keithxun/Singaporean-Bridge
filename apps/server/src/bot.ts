import {
  canFollow,
  isLegalPlay,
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

  // If someone already bid: only bid if we have higher level
  if (view.highestBid) {
    const currentLevel = view.highestBid.bid.level;
    // Adjust threshold up based on opponent bid strength (don't over-bid)
    if (myBidLevel && myBidLevel > currentLevel) {
      return { level: myBidLevel, trump: bestSuit(hand) };
    }
    return 'pass';
  }

  // No one has bid: bid our level if we have one
  if (!myBidLevel) {
    return 'pass';
  }

  return { level: myBidLevel, trump: bestSuit(hand) };
}

export function botCallPartner(hand: Card[], trumpSuit?: string): Card {
  const pointMap: Record<string, number> = { A: 4, K: 3, Q: 2, J: 1 };

  // Strategy: 70% call trump (strong partner setup), 30% call balanced card
  const usesTrump = Math.random() < 0.7;

  if (usesTrump && trumpSuit && trumpSuit !== 'NT' && SUITS.includes(trumpSuit as any)) {
    // Call highest trump not in hand
    const trumpRanks = [...RANKS].reverse();
    for (const rank of trumpRanks) {
      const card: Card = { suit: trumpSuit as Exclude<Trump, 'NT'>, rank };
      if (!hand.some((h) => h.suit === card.suit && h.rank === card.rank)) {
        return card;
      }
    }
  }

  // Fallback: call a card that helps distribute strength
  // Prefer mid-range cards (not A-K which might be critical)
  const allCards: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      allCards.push({ suit, rank });
    }
  }
  const available = allCards.filter((c) => !hand.some((h) => h.suit === c.suit && h.rank === c.rank));

  // Prefer balanced cards (not all honors)
  const midCards = available.filter((c) => {
    const pts = pointMap[c.rank] || 0;
    return pts <= 2; // Jack and below, avoid A-K
  });

  if (midCards.length > 0) {
    return midCards[Math.floor(Math.random() * midCards.length)];
  }

  return available[Math.floor(Math.random() * available.length)];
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
    const partnerConfirmed = view.partnerSeatRevealed !== undefined;
    const shownOuts = getShownOuts(view);
    const played = getPlayedCards(view);
    const remainingTrumps = countRemainingTrumps(view, hand, contract?.trump);

    // Opening lead
    if (!trick || trick.cards.length === 0) {
      return selectOpeningLead(legal, view, hand, shownOuts, played);
    }

    // Follow suit if possible
    const ledSuit = trick.cards[0].card.suit;
    const suitCards = legal.filter((c) => c.suit === ledSuit);
    const positionInTrick = trick.cards.length; // 0=lead,1=second,2=third,3=fourth

    if (suitCards.length > 0) {
      return selectFollowCard(suitCards, trick, view, hand, contract?.trump, positionInTrick, played);
    }

    // Cannot follow suit
    const trickWinner = winnerOfTrick(trick, contract?.trump || 'NT');
    const partnerIsWinning = partnerConfirmed && trickWinner === view.partnerSeatRevealed;
    const winningCard = trick.cards.find((t) => t.seat === trickWinner)?.card;

    // If partner is winning with high card: throw off-suit (signal)
    if (partnerIsWinning && winningCard && ['A', 'K', 'Q'].includes(winningCard.rank)) {
      const offSuit = legal.filter((c) => !contract || c.suit !== contract.trump);
      if (offSuit.length > 0) {
        offSuit.sort((a, b) => RANK_ORDER[a.rank] - RANK_ORDER[b.rank]);
        return offSuit[0];
      }
    }

    // Trump logic
    if (contract) {
      const trumpCards = legal.filter((c) => c.suit === contract.trump);
      if (trumpCards.length > 0) {
        // Analyze if we should trump
        if (shouldTrump(trick, winningCard, trumpCards, partnerIsWinning, remainingTrumps)) {
          return selectTrumpCard(trumpCards, winningCard, partnerIsWinning);
        } else {
          // Throw off-suit low card
          const offSuit = legal.filter((c) => c.suit !== contract.trump);
          if (offSuit.length > 0) {
            offSuit.sort((a, b) => RANK_ORDER[a.rank] - RANK_ORDER[b.rank]);
            return offSuit[0];
          }
        }
      }
    }

    // Fallback: play smallest card
    legal.sort((a, b) => RANK_ORDER[a.rank] - RANK_ORDER[b.rank]);
    return legal[0];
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

// Determine if a seat is on declarer's side
function isDeclarerSide(seat: SeatIndex, view: PlayerView): boolean {
  if (!view.contract) return false;
  const declarer = view.contract.declarer;
  const partner = view.partnerSeatRevealed;
  return seat === declarer || (partner !== undefined && seat === partner);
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

// Count remaining trump cards
function countRemainingTrumps(view: PlayerView, hand: Card[], trump?: Trump): number {
  if (!trump || trump === 'NT') return 0;

  // Count trumps in hand
  const inHand = hand.filter((c) => c.suit === trump).length;

  // Estimate trumps played
  let played = 0;
  if (Array.isArray(view.tricks)) {
    for (const trick of view.tricks) {
      for (const { card } of trick.cards) {
        if (card.suit === trump) played++;
      }
    }
  }
  if (view.currentTrick) {
    for (const { card } of view.currentTrick.cards) {
      if (card.suit === trump) played++;
    }
  }

  // 13 total per suit, minus what we see
  return 13 - inHand - played;
}

// Decide if we should trump this trick
function shouldTrump(
  trick: Trick,
  winningCard: Card | undefined,
  trumpCards: Card[],
  partnerIsWinning: boolean,
  remainingTrumps: number
): boolean {
  // Always trump if we can beat winner and partner isn't winning
  if (winningCard && !partnerIsWinning) {
    const lowestTrump = trumpCards.reduce((min, c) => RANK_ORDER[c.rank] < RANK_ORDER[min.rank] ? c : min);
    if (RANK_ORDER[lowestTrump.rank] > RANK_ORDER[winningCard.rank]) {
      return true; // We can beat them
    }
  }

  // Don't waste trump if partner is already winning
  if (partnerIsWinning) return false;

  // Don't waste high trump if many remain
  if (remainingTrumps > 5 && trumpCards[0].rank === 'A') return false;

  return false;
}

// Select which trump to play
function selectTrumpCard(trumpCards: Card[], winningCard: Card | undefined, partnerIsWinning: boolean): Card {
  if (partnerIsWinning) {
    // Throw smallest trump
    trumpCards.sort((a, b) => RANK_ORDER[a.rank] - RANK_ORDER[b.rank]);
    return trumpCards[0];
  }

  // Try to win with smallest possible trump
  trumpCards.sort((a, b) => RANK_ORDER[a.rank] - RANK_ORDER[b.rank]);
  if (winningCard) {
    for (const trump of trumpCards) {
      if (RANK_ORDER[trump.rank] > RANK_ORDER[winningCard.rank]) {
        return trump; // Return smallest trump that beats winner
      }
    }
  }

  return trumpCards[0]; // Fallback: play smallest
}

// Select opening lead card
function selectOpeningLead(legal: Card[], view: PlayerView, hand: Card[], shownOuts: Map<SeatIndex, Set<string>>, played: Set<string>): Card {
  const partnerConfirmed = view.partnerSeatRevealed !== undefined;
  const onDeclarerSide = isDeclarerSide(view.seat, view);

  if (onDeclarerSide) {
    // Declaring side: lead from suit partner is void in (help partner ruff)
    if (partnerConfirmed && view.partnerSeatRevealed) {
      const partnerVoids = shownOuts.get(view.partnerSeatRevealed) || new Set();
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

// Select which card to play when following suit
function selectFollowCard(suitCards: Card[], trick: Trick, view: PlayerView, hand: Card[], trump: Trump | undefined, positionInTrick: number, played: Set<string>): Card {
  const trickWinner = winnerOfTrick(trick, trump || 'NT');
  const partnerConfirmed = view.partnerSeatRevealed !== undefined;
  const partnerIsWinning = partnerConfirmed && trickWinner === view.partnerSeatRevealed;
  const winningCard = trick.cards.find((t) => t.seat === trickWinner)?.card;

  // Second hand low: play low unless we can beat a dangerous card
  if (positionInTrick === 1 && !partnerIsWinning) {
    const opponentHigh = winningCard && ['A', 'K'].includes(winningCard.rank);
    if (!opponentHigh) {
      // Safe to play low (second hand low principle)
      suitCards.sort((a, b) => RANK_ORDER[a.rank] - RANK_ORDER[b.rank]);
      return suitCards[0];
    }
  }

  // If partner is winning: play low (keep honors)
  if (partnerIsWinning) {
    suitCards.sort((a, b) => RANK_ORDER[a.rank] - RANK_ORDER[b.rank]);
    return suitCards[0];
  }

  // Third hand high: if third to play, try to win
  const canBeat = suitCards.some((c) => winningCard ? RANK_ORDER[c.rank] > RANK_ORDER[winningCard.rank] : true);

  if (canBeat) {
    // Card counting: check if Ace is still out — if so, play King to smoke it out
    if (winningCard && trump && suitCards.some(c => c.rank === 'K')) {
      const aceOfSuit = `A${suitCards[0].suit}`;
      if (!played.has(aceOfSuit) && !hand.some(h => h.suit === suitCards[0].suit && h.rank === 'A')) {
        const king = suitCards.find(c => c.rank === 'K');
        if (king) return king; // Play king to force ace
      }
    }
    // Play smallest winning card (honor retention)
    suitCards.sort((a, b) => RANK_ORDER[a.rank] - RANK_ORDER[b.rank]);
    for (const card of suitCards) {
      if (winningCard ? RANK_ORDER[card.rank] > RANK_ORDER[winningCard.rank] : true) return card;
    }
  }

  // Cannot beat: play smallest
  suitCards.sort((a, b) => RANK_ORDER[a.rank] - RANK_ORDER[b.rank]);
  return suitCards[0];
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

function winnerOfTrick(trick: Trick, trump: Trump): SeatIndex {
  if (trick.cards.length === 0) throw new Error('Cannot determine winner of empty trick');
  const led = trick.cards[0].card.suit;
  let winner: SeatIndex = trick.cards[0].seat;
  let winningCard: Card = trick.cards[0].card;

  for (let i = 1; i < trick.cards.length; i++) {
    const { seat, card } = trick.cards[i];
    if (
      (trump !== 'NT' && card.suit === trump && winningCard.suit !== trump) ||
      (card.suit === winningCard.suit && RANK_ORDER[card.rank] > RANK_ORDER[winningCard.rank])
    ) {
      winner = seat;
      winningCard = card;
    }
  }
  return winner;
}
