// Sets each card's grouping with its neighbors, then hands each finished group of cards to `onGroup`.
export function updateCardGroups(view, canGroup, onGroup) {
  const collection = view.collection;
  let group = [];

  view.children.each(child => {
    const index = collection.indexOf(child.model);
    const continues = canGroup(child.model, collection.at(index + 1));

    child.setGrouping(index > 0 && canGroup(collection.at(index - 1), child.model), continues);
    group.push(child);
    if (continues) return;

    onGroup(group);
    group = [];
  });
}
