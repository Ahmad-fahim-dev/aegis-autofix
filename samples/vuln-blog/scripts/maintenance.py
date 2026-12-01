"""Maintenance entrypoint."""
import sys


def main():
    task = sys.argv[1] if len(sys.argv) > 1 else "vacuum"
    print(f"running maintenance task: {task}")


if __name__ == "__main__":
    main()
