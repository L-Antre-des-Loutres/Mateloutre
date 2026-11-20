import {Otterbots} from "./otterbots";
import {announceMonthlyShiny, previewNextMonthlyShiny, scrapeNews} from "./app/config/task";

// Get bot instance
const bot = new Otterbots();

// Start the bot
bot.start();
bot.setActivity("watching", "Who's that Pokémon?!")

// Start tasks
bot.initTask()

// Trigger initial scraping once the bot is ready
bot.getClient().on('clientReady', async () => {
    await scrapeNews();

    // Dev only: send the monthly shiny announcement and next month's preview on every start, to test them
    if (process.env.NODE_ENV === "dev") {
        await announceMonthlyShiny(new Date(), true);
        await previewNextMonthlyShiny(new Date(), true);
    }
});
