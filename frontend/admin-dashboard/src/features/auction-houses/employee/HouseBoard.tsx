import type { ReactNode } from "react";
import type { Card, Column, HouseBadge } from "../model/types";

/** One house's columns. Cards carry no crest or stripe here. Dragging follows `card.can_move` and what a
 *  column means; a refused drop explains itself through `onRefused`. */
export function HouseBoard(props: {
  columns: Column[];
  cards: Card[];
  onOpen: (card: Card) => void;
  onMove: (card: Card, column: Column) => void;
  onRefused: (reason: string) => void;
}): ReactNode {
  return props.columns.length;
}

/** A card anywhere. Give `house` only where houses are mixed: it adds the crest and the stripe. */
export function TaskCard(props: { card: Card; house?: HouseBadge; onOpen: () => void; draggable?: boolean }): ReactNode {
  return props.card.title;
}
