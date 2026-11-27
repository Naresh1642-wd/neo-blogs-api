/**
 * Replaces all stories with a set of sample blogs.
 *
 *   npx tsx scripts/seed.ts <authorEmailOrId> [backupFile]
 *
 * - Backs up existing posts to JSON first (default: ./seed-backup.json).
 * - Deletes every post, removes dangling bookmarks, then inserts the samples
 *   as published stories by the given user, dated over the past few weeks.
 * - Does not invent likes, views or comments.
 */
import dotenv from 'dotenv'
import fs from 'node:fs'
import mongoose from 'mongoose'

dotenv.config()

import PostMessage from '../models/postMessage.js'
import User from '../models/user.js'
import { stripHtml } from '../utils/postRules.js'

interface Seed {
  title: string
  tags: string[]
  html: string
}

const code = (s: string) => `<pre class="ql-syntax" spellcheck="false">${s.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`

const POSTS: Seed[] = [
  {
    title: 'Understanding the JavaScript Event Loop',
    tags: ['JavaScript', 'Fundamentals'],
    html: `<p>JavaScript runs on a single thread, yet it handles clicks, timers and network calls without freezing. The event loop is the reason, and understanding it clears up most "why did that run first?" bugs.</p>
<h2>The call stack and the queues</h2>
<p>Synchronous code runs on the call stack. When you schedule asynchronous work, the browser (or Node) hands it off and later places a callback in a queue. The event loop's job is simple: when the stack is empty, take the next task and run it.</p>
<h2>Microtasks beat macrotasks</h2>
<p>There are two kinds of queues. Promise callbacks go into the <strong>microtask</strong> queue; timers and I/O go into the <strong>macrotask</strong> queue. After each task, every pending microtask runs before the next macrotask starts.</p>
${code(`console.log('1: sync')
setTimeout(() => console.log('4: timeout'), 0)
Promise.resolve().then(() => console.log('3: promise'))
console.log('2: sync')`)}
<p>The output is 1, 2, 3, 4. The promise wins over the zero-delay timeout every time.</p>
<h2>Practical takeaways</h2>
<ul><li>Long synchronous loops block rendering. Split heavy work into chunks.</li><li><code>setTimeout(fn, 0)</code> means "after the current work and all microtasks", not "now".</li><li>An endless chain of promises can starve the page, because microtasks never yield.</li></ul>`,
  },
  {
    title: 'Seven React Hooks Mistakes and How to Avoid Them',
    tags: ['React', 'JavaScript', 'Tutorial'],
    html: `<p>Hooks made React code shorter, but they also introduced a new set of subtle bugs. These are the ones I see most often in code review.</p>
<h2>1. Missing dependencies</h2>
<p>If an effect uses a value, it belongs in the dependency array. Silencing the lint rule usually hides a stale-closure bug rather than fixing it.</p>
<h2>2. Using state for derived data</h2>
<p>If a value can be computed from props or other state, compute it during render. Storing it in state means you now have to keep two things in sync.</p>
<h2>3. Effects that should be event handlers</h2>
<p>Sending a request because the user clicked a button belongs in the click handler. Effects are for synchronising with something outside React, not for reacting to your own events.</p>
<h2>4. Creating objects in dependencies</h2>
<p>An object or function created inline is new on every render, so an effect that depends on it re-runs every time. Memoise it or move it outside the component.</p>
<h2>5. Forgetting cleanup</h2>
<p>Subscriptions, timers and listeners need a cleanup function, or you leak them every time the component re-renders or unmounts.</p>
<h2>6. Ignoring race conditions</h2>
<p>When a request depends on changing input, an older response can arrive after a newer one. Track an <code>active</code> flag in the effect and ignore results once it is cleaned up.</p>
<h2>7. Overusing memoisation</h2>
<p><code>useMemo</code> and <code>useCallback</code> have a cost. Reach for them when you have measured a problem or need a stable reference, not by default.</p>`,
  },
  {
    title: 'A Practical Guide to MongoDB Indexing',
    tags: ['MongoDB', 'Databases', 'Performance'],
    html: `<p>Without an index, MongoDB scans every document in a collection to answer a query. That is fine at a hundred documents and painful at a million. Indexes are the single biggest lever you have for query speed.</p>
<h2>Start with your queries</h2>
<p>Index what you actually filter and sort on. Look at your most frequent queries first, then create indexes to match them, not the other way round.</p>
${code(`// Fast lookups of one author's recent posts
db.posts.createIndex({ creator: 1, createdAt: -1 })`)}
<h2>Compound index order matters</h2>
<p>A compound index supports queries on its leading fields. The index above helps filtering by <code>creator</code> alone, or by <code>creator</code> and sorting by date, but not filtering by date alone. A good rule of thumb is equality fields first, then sort fields, then range fields.</p>
<h2>Check with explain</h2>
<p>Run <code>.explain('executionStats')</code> and compare <code>totalDocsExamined</code> with <code>nReturned</code>. When those numbers are close, the query is using its index well.</p>
<h2>Indexes are not free</h2>
<p>Every index costs memory and slows writes, because it must be updated on each insert. Remove indexes you no longer use rather than collecting them.</p>`,
  },
  {
    title: 'Designing Accessible Forms That Everyone Can Use',
    tags: ['Accessibility', 'Design', 'HTML'],
    html: `<p>Forms are where people give you their time, money and data. If they cannot complete one, they leave. Accessible forms are also simply better forms for everyone.</p>
<h2>Always use real labels</h2>
<p>A placeholder is not a label: it disappears as soon as someone types and is often too low-contrast to read. Use a <code>&lt;label&gt;</code> connected to its input, so screen readers announce it and clicking the text focuses the field.</p>
<h2>Explain errors clearly</h2>
<p>Say what went wrong and how to fix it: "Enter a date like 24/06/2026" beats "Invalid input". Do not rely on colour alone to show an error; add text or an icon, and move focus to the first problem.</p>
<h2>Use the right input types</h2>
<ul><li><code>type="email"</code> and <code>type="tel"</code> bring up the correct mobile keyboard.</li><li><code>autocomplete</code> attributes let browsers fill in details for you.</li><li>Group related options with <code>&lt;fieldset&gt;</code> and <code>&lt;legend&gt;</code>.</li></ul>
<h2>Test with your keyboard</h2>
<p>Put your mouse away and complete the form using only Tab, Shift+Tab, Space and Enter. If you get lost or cannot see where focus is, a lot of your users will too.</p>`,
  },
  {
    title: 'Git Workflows for Small Teams',
    tags: ['Git', 'Teamwork', 'Engineering'],
    html: `<p>You do not need a complicated branching model to ship reliably. Small teams do best with a workflow that is easy to remember and hard to misuse.</p>
<h2>Keep one long-lived branch</h2>
<p>Treat <code>main</code> as always deployable. Everyone works on short-lived feature branches and merges back through a pull request. The shorter a branch lives, the fewer painful merge conflicts you will meet.</p>
<h2>Small pull requests win</h2>
<p>A change of 100 lines gets a careful review; a change of 1,500 lines gets a rubber stamp. Split work into pieces a colleague can understand in ten minutes.</p>
<h2>Rebase or merge?</h2>
<p>Either works as long as the team agrees. A common approach is to rebase your own branch to stay current, and use a squash merge into main to keep the history readable.</p>
<h2>Protect main</h2>
<p>Require passing checks and at least one review before merging. It takes five minutes to set up and prevents the kind of Friday-evening mistake nobody enjoys.</p>`,
  },
  {
    title: 'REST or GraphQL? An Honest Comparison',
    tags: ['API', 'GraphQL', 'Architecture'],
    html: `<p>The debate is often framed as one replacing the other. In practice they solve different problems, and the right choice depends on your clients and your team.</p>
<h2>Where REST shines</h2>
<p>REST maps neatly onto resources, works with every HTTP tool, and caches well because each URL identifies one thing. For a public API or a simple app, it is hard to beat for clarity.</p>
<h2>Where GraphQL shines</h2>
<p>When many different clients need different slices of the same data, GraphQL lets each one ask for exactly what it needs in a single request. That avoids both over-fetching and the chain of round trips.</p>
<h2>The costs people forget</h2>
<ul><li>GraphQL needs query-cost limits, or one expensive query can overwhelm your server.</li><li>HTTP caching is harder because everything is a POST to one endpoint.</li><li>REST can suffer from endpoint sprawl when every screen wants a custom shape.</li></ul>
<blockquote>Choose the tool that fits your problem today, not the one that looks best on a conference slide.</blockquote>`,
  },
  {
    title: 'CSS Grid vs Flexbox: When to Use Which',
    tags: ['CSS', 'Design', 'Frontend'],
    html: `<p>Flexbox and Grid are not rivals. They are two layout tools, and knowing which to pick makes your CSS shorter and sturdier.</p>
<h2>Flexbox is one-dimensional</h2>
<p>Use it to lay items out in a single row or column: navigation bars, button groups, centring something inside a box. Flexbox lets the content decide how much space it needs.</p>
<h2>Grid is two-dimensional</h2>
<p>Use it when you care about rows and columns at the same time: page layouts, card galleries, dashboards. With Grid, the layout decides where the content goes.</p>
${code(`.gallery {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 1.5rem;
}`)}
<p>That single rule gives you a responsive gallery with no media queries.</p>
<h2>Use them together</h2>
<p>A common pattern is Grid for the overall page and Flexbox inside each component. If you find yourself fighting one tool, try the other.</p>`,
  },
  {
    title: 'How to Write Clear Commit Messages',
    tags: ['Git', 'Best Practices', 'Engineering'],
    html: `<p>Your future self will read your commit history while debugging something urgent. A few seconds spent on a good message can save that person a lot of time.</p>
<h2>The shape of a good message</h2>
<p>Start with a short summary line of around 50 characters, written in the imperative mood: "Fix login redirect loop", not "Fixed" or "Fixes". Leave a blank line, then explain the reason for the change if it is not obvious.</p>
<h2>Explain why, not what</h2>
<p>The diff already shows what changed. The message should capture what the diff cannot: the problem, the options you considered, and why you chose this one.</p>
${code(`Fix duplicate emails on password reset

The reset endpoint ran twice when the client retried after a
timeout. Make the token single-use so a retry is harmless.`)}
<h2>One idea per commit</h2>
<p>Commits that do one thing are easier to review, revert and bisect. If you need the word "and" in the summary, consider splitting it.</p>`,
  },
  {
    title: 'How to Read Unfamiliar Code Faster',
    tags: ['Career', 'Productivity', 'Engineering'],
    html: `<p>Most of a developer's career is spent reading code written by someone else. Getting good at it is a bigger boost than learning another framework.</p>
<h2>Begin with the entry point</h2>
<p>Find where execution starts: a <code>main</code> function, a route table, a component tree root. Follow one real path, such as "user clicks Save", from start to finish before trying to understand everything.</p>
<h2>Run it</h2>
<p>Reading alone is slow. Start the app, add a log line, or step through with a debugger. Seeing real values makes the structure click far faster than staring at it.</p>
<h2>Use the tests as documentation</h2>
<p>Tests show how the author expected the code to be used and what edge cases they worried about. They are often the quickest summary of behaviour.</p>
<h2>Write down what you learn</h2>
<p>Sketch a small diagram or notes as you go. Explaining it back in your own words is the surest check that you really understood it.</p>`,
  },
  {
    title: 'Docker for Beginners: Your First Container',
    tags: ['Docker', 'DevOps', 'Tutorial'],
    html: `<p>Docker packages your application and everything it needs into a container that runs the same way on any machine. That ends the classic "but it works on my laptop" conversation.</p>
<h2>Images and containers</h2>
<p>An <strong>image</strong> is a read-only template: your code, runtime and dependencies. A <strong>container</strong> is a running instance of that image. You can start many containers from one image.</p>
<h2>A minimal Dockerfile</h2>
${code(`FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
EXPOSE 3000
CMD ["node", "index.js"]`)}
<p>Copying <code>package.json</code> first means Docker can reuse the cached dependency layer when only your source code changes, which makes rebuilds much faster.</p>
<h2>Build and run</h2>
${code(`docker build -t my-app .
docker run -p 3000:3000 my-app`)}
<p>Add a <code>.dockerignore</code> file with <code>node_modules</code> and <code>.git</code> so you do not copy them into the image.</p>`,
  },
  {
    title: 'TypeScript Narrowing Explained Simply',
    tags: ['TypeScript', 'JavaScript', 'Tutorial'],
    html: `<p>TypeScript often knows more about your variables than you expect. Narrowing is how it refines a broad type, like <code>string | number</code>, into something specific inside a block of code.</p>
<h2>Built-in checks</h2>
<p><code>typeof</code>, <code>instanceof</code>, equality checks and truthiness all narrow types automatically.</p>
${code(`function format(value: string | number) {
  if (typeof value === 'string') {
    return value.toUpperCase() // string here
  }
  return value.toFixed(2) // number here
}`)}
<h2>Discriminated unions</h2>
<p>Give each variant a literal tag, and a simple check narrows the whole object.</p>
${code(`type Result =
  | { ok: true; data: string }
  | { ok: false; error: string }

function show(r: Result) {
  return r.ok ? r.data : r.error
}`)}
<h2>Prefer narrowing over casting</h2>
<p>An <code>as</code> cast tells the compiler to trust you. Narrowing proves it. When you can, check the value instead of asserting it, and your types will keep protecting you.</p>`,
  },
  {
    title: 'Building a Design System Without a Dedicated Designer',
    tags: ['Design', 'Frontend', 'Teamwork'],
    html: `<p>You do not need a large team or a polished Figma library to get consistency. A small set of well-chosen decisions goes a long way.</p>
<h2>Start with tokens</h2>
<p>Define your colours, spacing scale, font sizes and border radii once, as variables, and use only those values. Most visual inconsistency comes from developers picking "close enough" numbers.</p>
<h2>Build the boring components first</h2>
<p>Buttons, inputs, cards and modals cover the majority of any interface. Make each one accessible and complete, with hover, focus, disabled and error states, before building anything fancier.</p>
<h2>Document by example</h2>
<p>A single page that shows each component in every state is better than a long manual. It doubles as a visual test: if something looks wrong there, it is wrong everywhere.</p>
<h2>Keep it small</h2>
<p>Resist adding a variant for every request. A system with fewer, more flexible parts is easier to learn and to keep consistent.</p>`,
  },
  {
    title: 'The Case for Boring Technology',
    tags: ['Architecture', 'Opinion', 'Engineering'],
    html: `<p>Every team has a limited number of "innovation tokens". Spend them on the thing that makes your product different, not on your database or your build tool.</p>
<h2>Known problems beat unknown ones</h2>
<p>A mature tool has well-documented failure modes, plenty of answers online and engineers who have already hit your bugs. A shiny new tool has failure modes nobody has written down yet, and you will be the one to discover them at 2 a.m.</p>
<h2>Boring does not mean old</h2>
<p>It means proven and well understood. PostgreSQL, a mainstream web framework and a plain queue are boring in the best way.</p>
<h2>When to be adventurous</h2>
<p>Choose a new technology when the old one genuinely cannot do the job, and when the potential payoff is large enough to justify the learning cost and the risk. Make that choice deliberately, and only once or twice per project.</p>
<blockquote>The goal is not to avoid new things. It is to be intentional about where you take on risk.</blockquote>`,
  },
  {
    title: 'Error Handling in Express That Does Not Hang Requests',
    tags: ['Node.js', 'Express', 'Backend'],
    html: `<p>In Express 4, an exception thrown inside an async route handler is not caught. The promise rejects, nobody handles it, and the client waits until it times out. Here is how to avoid that.</p>
<h2>Wrap async handlers</h2>
${code(`const asyncHandler = (fn) => (req, res, next) =>
  fn(req, res).catch(next)

app.get('/posts/:id', asyncHandler(async (req, res) => {
  const post = await Post.findById(req.params.id)
  if (!post) return res.status(404).json({ message: 'Not found' })
  res.json(post)
}))`)}
<h2>Add one error middleware</h2>
<p>An error handler has four arguments and goes after your routes. It is the safety net for everything you did not anticipate.</p>
${code(`app.use((err, req, res, next) => {
  console.error(err)
  res.status(500).json({ message: 'Something went wrong' })
})`)}
<h2>Do not leak internals</h2>
<p>Log the real error on the server, but send clients a generic message. Stack traces and database errors help attackers more than they help users.</p>`,
  },
  {
    title: 'Core Web Vitals: What They Measure and How to Improve Them',
    tags: ['Performance', 'Frontend', 'SEO'],
    html: `<p>Core Web Vitals are Google's way of measuring how a page feels to a real person. They also influence search ranking, so they are worth understanding.</p>
<h2>Largest Contentful Paint (LCP)</h2>
<p>How quickly the main content appears. Aim for under 2.5 seconds. Compress and properly size your hero image, serve it from a CDN, and avoid blocking the page with large scripts.</p>
<h2>Interaction to Next Paint (INP)</h2>
<p>How quickly the page responds when someone taps or types. Keep long tasks short, defer non-essential JavaScript and avoid heavy work inside event handlers.</p>
<h2>Cumulative Layout Shift (CLS)</h2>
<p>How much the layout jumps around while loading. Set width and height on images and reserve space for ads or embeds, so content does not move after it appears.</p>
<h2>Measure real users</h2>
<p>Lab tools like Lighthouse are useful for debugging, but field data from real visitors shows what people actually experience. Check both.</p>`,
  },
  {
    title: 'Deep Work for Developers',
    tags: ['Productivity', 'Career', 'Opinion'],
    html: `<p>The hardest problems in software need long, uninterrupted stretches of thought. Yet most workdays are built from interruptions.</p>
<h2>Protect a block of time</h2>
<p>Choose two or three hours each day when you are at your sharpest and treat them as meetings with yourself. Close chat, silence notifications and tell your team when you will be back.</p>
<h2>Decide what you will do before you start</h2>
<p>Spending the first fifteen minutes choosing a task is a quiet way to lose the session. Write tomorrow's one most important task at the end of today.</p>
<h2>Make interruptions cheap</h2>
<ul><li>Keep a notepad open for stray thoughts, so you can capture them without switching tasks.</li><li>Batch email and chat into set times.</li><li>Leave a note for yourself when stopping mid-task: what you just did and what comes next.</li></ul>
<h2>Rest is part of the work</h2>
<p>Deep focus is tiring. Short breaks and a firm end to the day make the next day's focus better, not worse.</p>`,
  },
  {
    title: 'JWT Authentication Pitfalls to Avoid',
    tags: ['Security', 'Authentication', 'Backend'],
    html: `<p>JSON Web Tokens are popular because they are easy to start with. They are also easy to get subtly wrong, and mistakes here are security bugs.</p>
<h2>Always verify the signature</h2>
<p>Decoding a token only reads its contents. It does not prove anyone issued it. Accepting a decoded but unverified token lets anyone forge an identity, so always verify against your secret.</p>
<h2>Keep secrets and lifetimes sensible</h2>
<p>Use a long, random signing secret that never goes into source control. Give access tokens a short life, such as 15 minutes to an hour, and use a refresh mechanism if you need longer sessions.</p>
<h2>Do not put sensitive data in the payload</h2>
<p>The payload is encoded, not encrypted: anyone holding the token can read it. Store an identifier, not passwords or personal details.</p>
<h2>Think about where you store it</h2>
<p>A token in <code>localStorage</code> is exposed to any script on your page, so an XSS bug becomes an account takeover. An <code>HttpOnly</code> cookie is not readable by scripts, though it needs CSRF protection. There is no perfect answer, only trade-offs to choose knowingly.</p>`,
  },
  {
    title: 'Colour Theory for Interface Design',
    tags: ['Design', 'Colour', 'UI'],
    html: `<p>You do not need to be an artist to choose colours that look good and work well. A few principles cover most of what you need.</p>
<h2>Start with one brand colour</h2>
<p>Pick a single primary colour, then generate a scale of lighter and darker shades from it. Use the lightest for backgrounds and the darkest for text and borders.</p>
<h2>Neutrals do the heavy lifting</h2>
<p>Most of an interface is neutral greys. Choose greys with a hint of your brand hue so everything feels related rather than flat.</p>
<h2>Contrast is not optional</h2>
<p>Text needs enough contrast against its background to be readable: at least 4.5:1 for normal text under WCAG guidelines. Check your colours with a contrast tool, especially for light grey text and coloured buttons.</p>
<h2>Do not rely on colour alone</h2>
<p>About one in twelve men has some form of colour blindness. Pair colour with text, icons or patterns so that success, warning and error states are clear to everyone.</p>
<h2>Plan for dark mode early</h2>
<p>Define colours by purpose, such as "surface" and "text-muted", rather than by value. Swapping the palette then becomes a change in one place.</p>`,
  },
  {
    title: 'Getting the Most Out of AI Coding Assistants',
    tags: ['AI', 'Productivity', 'Engineering'],
    html: `<p>AI assistants can make you faster, but only if you stay in charge. Treat them like a very quick, very confident junior colleague: useful, and in need of review.</p>
<h2>Give context, not just a request</h2>
<p>Tell the assistant what you are building, which framework and version you use, and what constraints apply. A specific prompt produces specific, usable code.</p>
<h2>Work in small steps</h2>
<p>Ask for one function or one change at a time. Small outputs are easier to read, test and correct than a huge generated file.</p>
<h2>Always verify</h2>
<p>Read the code, run it and write tests. Assistants can invent functions that do not exist or miss edge cases while sounding certain. You are accountable for what you commit.</p>
<h2>Use it to learn</h2>
<p>Ask it to explain code you do not understand, compare approaches or find holes in your reasoning. That builds your skills instead of replacing them.</p>
<blockquote>The best results come from developers who understand the problem well enough to judge the answer.</blockquote>`,
  },
  {
    title: 'Writing Technical Posts That People Actually Finish',
    tags: ['Writing', 'Career', 'Blogging'],
    html: `<p>Plenty of technical posts are accurate and still go unread. The difference is rarely knowledge; it is how the post respects the reader's time.</p>
<h2>Know who you are writing for</h2>
<p>Decide whether your reader is a beginner or an expert, and say so near the top. A clear audience tells you what to explain and what to leave out.</p>
<h2>Lead with the point</h2>
<p>Put the problem and the answer in the first few paragraphs. Readers decide quickly whether a post is for them; give them a reason to stay.</p>
<h2>Show, then explain</h2>
<p>Short, working code examples teach faster than paragraphs of description. Keep each example focused on one idea, and make sure it actually runs.</p>
<h2>Make it easy to scan</h2>
<ul><li>Use descriptive headings so readers can jump to what they need.</li><li>Keep paragraphs short.</li><li>Cut every sentence that does not help the reader.</li></ul>
<h2>Edit, then edit again</h2>
<p>Read the post aloud, delete a third of it, and ask a colleague to follow it without your help. Where they get stuck is where your writing needs work.</p>`,
  },
]

async function main() {
  const email = process.argv[2]
  const backupFile = process.argv[3] || './seed-backup.json'
  if (!email) throw new Error('Usage: npx tsx scripts/seed.ts <authorEmailOrId> [backupFile]')
  if (!process.env.CONNECTION_URL) throw new Error('CONNECTION_URL is not set')

  await mongoose.connect(process.env.CONNECTION_URL)
  try {
    const author = mongoose.isValidObjectId(email)
      ? await User.findById(email)
      : await User.findOne({
          email: new RegExp(`^${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
        })
    if (!author) throw new Error('No matching user found')

    const existing = await PostMessage.find({}).lean()
    fs.writeFileSync(backupFile, JSON.stringify(existing, null, 2))
    console.log(`Backed up ${existing.length} existing post(s) to ${backupFile}`)

    const removed = await PostMessage.deleteMany({})
    const cleaned = await User.updateMany({ bookmarks: { $exists: true, $ne: [] } }, { $set: { bookmarks: [] } })
    console.log(`Deleted ${removed.deletedCount} post(s); cleared bookmarks on ${cleaned.modifiedCount} user(s)`)

    const now = Date.now()
    const DAY = 24 * 60 * 60 * 1000
    const docs = POSTS.map((p, i) => ({
      title: p.title,
      message: p.html,
      plainText: stripHtml(p.html),
      name: author.name,
      creator: String(author._id),
      tags: p.tags,
      selectedFile: '',
      status: 'published' as const,
      // newest first, spread over ~3 weeks at slightly irregular times
      createdAt: new Date(now - i * 1.05 * DAY - ((i * 7) % 11) * 60 * 60 * 1000),
    }))
    const created = await PostMessage.insertMany(docs)
    console.log(`Inserted ${created.length} post(s) by ${author.name}`)
  } finally {
    await mongoose.disconnect()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
