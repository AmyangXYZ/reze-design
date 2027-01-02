// What we write to everyone: what is new in the tool. Written here and shipped
// with the release it is about.

/** An announcement. A single effect or a small fix is none: the library shows
 *  its newest itself, and a batch goes out as one. */
export type PostSection = { head: string; text: string }
export type InboxPost = {
  id: string
  at: string
  title: { en: string; zh: string }
  body: { en: PostSection[]; zh: PostSection[] }
}

/** Newest first. */
export const INBOX_POSTS: InboxPost[] = [
  {
    id: "1.13.0",
    at: "2027-01-01T16:00:00Z",
    title: { en: "What’s new in 1.13.0", zh: "1.13.0 更新" },
    body: {
      en: [
        { head: "Profile", text: "Your pinned scene is now a banner across your page, with your work right under it." },
        { head: "Gallery", text: "Every scene on one page, each cover in its own shape, vertical ones included." },
        { head: "Cloth", text: "Skirts swing out in a spin, pleats keep their folds, and layers pass through each other far less. Turn it on with the shirt button on a material." },
        { head: "Inbox", text: "Likes and forks of your work, the live chat and your local projects are all under your avatar, top right." },
      ],
      zh: [
        { head: "个人主页", text: "置顶的场景会成为页面顶部的大图，你的作品就在下面。" },
        { head: "画廊", text: "所有场景都在同一页，封面保持各自的比例，竖屏也能完整显示。" },
        { head: "布料", text: "转身时裙摆会甩开，百褶能保持折痕，多层布料互相穿插的情况少了很多。点击材质上的衬衫图标即可开启。" },
        { head: "消息", text: "作品收到的点赞和复刻、聊天室、本地项目，都在右上角的头像里。" },
      ],
    },
  },
]
