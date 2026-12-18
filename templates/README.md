# Plugin templates

One working skeleton per kind, the shape `jason plugin new <id> --kind <kind>` writes. Use that command, or copy a folder:

```sh
cp -R templates/notification ~/.jason/plugins/yourname-myplugin
# in plugin.yaml: set id to the folder's name, then the name, description and homepage
jason plugin validate ~/.jason/plugins/yourname-myplugin
jason plugin reload --reason "trying yourname-myplugin"
jason plugin list
```

| Folder | Kind | Implements |
|---|---|---|
| [`notification/`](notification) | `notification` | `notification.send`: delivers Jason's pointer to a webhook |
| [`subscriber/`](subscriber) | `subscriber` | `subscription.handle`: receives each journal line of the kinds granted, under the line's own kind |
| [`provider/`](provider) | `provider` | canonical operations, here `sender.list` against an HTTP API |

Each asks for the smallest capabilities that make it run against `api.example.com`; replace the host, the variable and
the calls with your vendor's. The author's guide is
[docs/plugins.md](https://github.com/reply-team/jason-ai/blob/main/docs/plugins.md) in the Jason repository; the
contract of each operation is under `docs/contracts/` there, with the conformance list a plugin has to meet.
These skeletons were not run against a Jason runtime in this repository: `jason plugin validate <dir>` is the check.
