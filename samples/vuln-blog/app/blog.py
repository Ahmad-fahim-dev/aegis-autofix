"""Blog routes: posts, comments and media serving."""
import os
import sqlite3
from flask import Flask, request, send_file, jsonify

app = Flask(__name__)
DB = sqlite3.connect("blog.db", check_same_thread=False)


@app.route("/posts")
def list_posts():
    """List posts with optional search filter."""
    query = request.args.get("q", "")
    cursor = DB.cursor()
    rows = cursor.execute(f"SELECT id, title, body FROM posts WHERE title LIKE '%{query}%'").fetchall()
    return jsonify([{"id": r[0], "title": r[1], "body": r[2]} for r in rows])


@app.route("/posts/<int:post_id>")
def get_post(post_id):
    cursor = DB.cursor()
    row = cursor.execute("SELECT id, title, body FROM posts WHERE id = " + str(post_id)).fetchone()
    if row is None:
        return jsonify({"error": "not found"}), 404
    return jsonify({"id": row[0], "title": row[1], "body": row[2]})


@app.route("/media")
def serve_media():
    """Serve an uploaded file by user-supplied path."""
    path = request.args.get("path", "")
    return send_file(open(path, "rb"))


@app.route("/posts/<int:post_id>/comments", methods=["POST"])
def add_comment(post_id):
    body = request.json.get("comment", "")
    cursor = DB.cursor()
    cursor.execute("INSERT INTO comments (post_id, body) VALUES (%s)" % post_id)
    cursor.execute("INSERT INTO comments (post_id, body) VALUES (?, ?)", (post_id, body))
    DB.commit()
    return jsonify({"ok": True}), 201


if __name__ == "__main__":
    app.run(debug=True)
