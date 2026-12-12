// Extra item sets defined by item NAME. Item IDs are resolved at load time from the
// OSRS Wiki mapping API, so a name that does not match an item is skipped (see console).
const namedSetDefs = (function () {
    const defs = [];
    const add = (set, pieces, cat) => defs.push({ set, pieces, cat });
    const legs = st => (st === 'lg' ? 'platelegs' : 'plateskirt');

    ['lg', 'sk'].forEach(st => {
        ['Bronze', 'Iron', 'Steel', 'Black', 'Mithril', 'Adamant'].forEach(m => {
            add(`${m} set (${st})`, [`${m} full helm`, `${m} platebody`, `${m} ${legs(st)}`, `${m} kiteshield`], 'metal');
        });
        ['Bronze', 'Iron', 'Steel', 'Black', 'Mithril', 'Adamant', 'Rune'].forEach(m => {
            add(`${m} gold-trimmed set (${st})`,
                [`${m} full helm (g)`, `${m} platebody (g)`, `${m} ${legs(st)} (g)`, `${m} kiteshield (g)`], 'metal');
            add(`${m} trimmed set (${st})`,
                [`${m} full helm (t)`, `${m} platebody (t)`, `${m} ${legs(st)} (t)`, `${m} kiteshield (t)`], 'metal');
        });
        add(`Rune armour set (${st})`, ['Rune full helm', 'Rune platebody', `Rune ${legs(st)}`, 'Rune kiteshield'], 'metal');
        add(`Dragon armour set (${st})`, ['Dragon full helm', 'Dragon platebody', `Dragon ${legs(st)}`, 'Dragon kiteshield'], 'metal');
        add(`Gilded armour set (${st})`, ['Gilded full helm', 'Gilded platebody', `Gilded ${legs(st)}`, 'Gilded kiteshield'], 'metal');

        ['Guthix', 'Saradomin', 'Zamorak'].forEach(g => {
            add(`${g} armour set (${st})`, [`${g} full helm`, `${g} platebody`, `${g} ${legs(st)}`, `${g} kiteshield`], 'god');
        });
        ['Ancient', 'Armadyl', 'Bandos'].forEach(g => {
            add(`${g} rune armour set (${st})`, [`${g} full helm`, `${g} platebody`, `${g} ${legs(st)}`, `${g} kiteshield`], 'god');
        });
    });

    ['Green', 'Blue', 'Red', 'Black'].forEach(c => {
        add(`${c} dragonhide set`, [`${c} d'hide body`, `${c} d'hide chaps`, `${c} d'hide vambraces`], 'hide');
    });
    ['Guthix', 'Saradomin', 'Zamorak', 'Ancient', 'Armadyl', 'Bandos'].forEach(g => {
        add(`${g} dragonhide set`, [`${g} coif`, `${g} d'hide body`, `${g} chaps`, `${g} bracers`], 'hide');
    });

    add('Mixed hide armour set', ['Mixed hide top', 'Mixed hide legs', 'Mixed hide boots', 'Mixed hide cape'], 'other');

    return defs;
})();
